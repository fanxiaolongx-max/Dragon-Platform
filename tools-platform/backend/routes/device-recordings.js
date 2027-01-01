'use strict';
// 硬件设备的长录音：设备上传（钥匙鉴权）和网页播放（登录鉴权）。处理见 models/device-recordings.js，协议见 docs/device-voice.md。
const express = require('express');
const { runWithTenant } = require('../models/tenant-context');
const { readPcmBody } = require('./device');

const MAX_BLOCK = 64 * 1024;

/** 标的重点：采样数，逗号分隔；看不懂的忽略，不影响录音。 */
const marksIn = req => String(req.query.mark || '').split(',').filter(value => /^\d{1,9}$/.test(value)).map(Number);

/** 挂在登录鉴权之前：/api/device/recording */
function createDeviceRouter({ keys = require('../models/device-keys-repository'), recordings = require('../models/device-recordings'), text = require('../models/device-recording-text').createRecordingText(), remote = require('../models/device-remote-recording').shared } = {}) {
    const router = express.Router();
    const route = work => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const body = await readPcmBody(req, MAX_BLOCK, '一次传得太多');
            const header = String(req.headers.authorization || '');
            const identity = await keys.authenticate(header.startsWith('Bearer ') ? header.slice(7).trim() : '');
            if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
            res.type('text/plain').send(await runWithTenant(identity.user.tenantId, () => work(req, identity, body)) ?? 'ok');
        } catch (error) {
            if (error.code === 'DEVICE_UPLOAD_ABORTED') return;
            if (!error.statusCode) console.error('[device] recording failed:', error.message);
            if (!res.headersSent) res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_RECORDING_ERROR', error: error.statusCode ? error.message : '保存录音失败' });
        }
    };
    const command = req => /^\d{1,10}$/.test(req.query.cmd || '') ? Number(req.query.cmd) : 0;   // 网页发起的录音带着指令编号
    router.post('/', route(async (req, { device, user }, body) => {
        const at = /^\d{1,9}$/.test(req.query.at || '') ? Number(req.query.at) : NaN;
        await recordings.append({ id: req.query.id, at, body, device, user, marks: marksIn(req) });
        const total = /^\d{1,9}$/.test(req.query.total || '') ? Number(req.query.total) : at + (body.length - 4) * 2;
        return remote.uploaded(device.id, command(req), total);
    }));
    router.post('/finish', route(async (req, { device }) => {
        let result = 'short';
        try {
            result = await recordings.finish({ id: req.query.id, deviceId: device.id, samples: Number(req.query.samples) || 0, marks: marksIn(req) });
            return result;
        } finally { remote.finished(device.id, command(req), result); }
    }));
    // 设备每隔几秒来问网页有没有让它录音：指令编号，没有是 0。能遥控电视的固件带 tv=1，编号后面可能还有一条电视指令（models/device-tv-remote.js）
    router.get('/command', route((req, { device }) => {
        const tv = device.web ? '' : require('../models/device-tv-remote').shared.poll(device.id, req.query.tv === '1');
        return `${remote.poll(device.id)}${tv ? ` ${tv}` : ''}`;
    }));
    // 在设备上看：最近的录音（每行一段）和一段录音的总结
    router.get('/recent', route((req, { user }) => text.recent({ username: user.username, ...(/^\d{1,2}$/.test(req.query.limit || '') ? { limit: Number(req.query.limit) } : {}) })));
    router.get('/notes', route((req, { user }) => text.notes({ username: user.username, id: req.query.id })));
    return router;
}

/** 挂在登录鉴权之后：/api/device-recordings/:id，支持拖动进度（Range）。 */
function createPlayRouter({ recordings = require('../models/device-recordings'), clips = require('../models/device-voice-clips'), voices = require('../models/recording-voices').createRecordingVoices() } = {}) {
    const router = express.Router();
    const answer = work => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        if (!req.user?.username) return res.status(401).json({ code: 'AUTH_REQUIRED', error: '请先登录' });
        try { res.json(await work(req)); } catch (error) {
            if (!error.statusCode) console.error('[device] recording speakers failed:', error.message);
            res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_RECORDING_ERROR', error: error.statusCode ? error.message : '处理录音失败' });
        }
    };
    // 最近的录音、总结和里面有谁（?all=1 连没分出说话人的也列出）；给说话人改名：{ from, to, index?（只改第几段）, learn?（记住声音）, canAsk?（允许提问） }
    router.get('/', answer(async req => ({ recordings: await voices.list(req.user.username, { all: req.query.all === '1' }) })));
    router.get('/:id/speaker', answer(req => voices.check({ id: req.params.id, username: req.user.username, name: String(req.query.name || '') })));
    router.post('/:id/speaker', answer(req => {
        const { from, to, index, learn, canAsk } = req.body || {};
        return voices.rename({ id: req.params.id, username: req.user.username, from: String(from || ''), to: String(to || ''), index: Number.isSafeInteger(index) && index >= 0 ? index : null, learn: learn === true, canAsk: canAsk === true });
    }));
    router.get('/:id', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const wanted = { id: req.params.id, username: req.user?.username };
            const found = wanted.username ? await recordings.playable(wanted) || await clips.playable(wanted) : null;
            if (!found) return res.status(404).json({ code: 'DEVICE_RECORDING_UNKNOWN', error: '没有这个录音' });
            res.type(found.type);
            res.sendFile(found.path, { dotfiles: 'allow', cacheControl: false }, error => {
                if (error && !res.headersSent) res.status(404).end();
            });
        } catch (error) {
            console.error('[device] recording play failed:', error.message);
            res.status(500).json({ code: 'DEVICE_RECORDING_ERROR', error: '读取录音失败' });
        }
    });
    return router;
}

/** 挂在登录鉴权之后：/api/voice-people，网页上管理本人的声纹名单。录入仍在设备上做。 */
function createPeopleRouter({ voiceprints = require('../models/voiceprints'), voices = require('../models/recording-voices').createRecordingVoices() } = {}) {
    const router = express.Router();
    const answer = work => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        if (!req.user?.username) return res.status(401).json({ code: 'AUTH_REQUIRED', error: '请先登录' });
        try {
            await work(req, req.user.username);
            res.json(await voiceprints.overview(req.user.username));
        } catch (error) {
            if (!error.statusCode) console.error('[device] voice people failed:', error.message);
            res.status(error.statusCode || 500).json({ code: error.code || 'VOICE_PEOPLE_ERROR', error: error.statusCode ? error.message : '处理声纹名单失败' });
        }
    };
    router.get('/', answer(async () => {}));
    router.post('/:id', answer(async (req, username) => {
        const stranger = (await voiceprints.overview(username)).people.find(person => person.id === req.params.id && !person.named);
        if (stranger && req.body?.name !== undefined) return void await voices.nameStranger({ username, from: stranger.name, to: String(req.body.name), canAsk: req.body.canAsk === true });
        if (req.body?.name !== undefined) await voiceprints.rename(username, req.params.id, String(req.body.name));
        if (typeof req.body?.canAsk === 'boolean') await voiceprints.setCanAsk(username, req.params.id, req.body.canAsk);
    }));
    router.delete('/:id', answer((req, username) => voiceprints.removePerson(username, req.params.id)));
    router.get('/:id/sample/:source', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        const found = req.user?.username ? await voiceprints.sample(req.user.username, req.params.id, req.params.source).catch(() => null) : null;
        if (!found) return res.status(404).json({ code: 'VOICE_SAMPLE_UNKNOWN', error: '没有样音' });
        res.type('audio/wav').sendFile(found, { dotfiles: 'allow', cacheControl: false }, error => { if (error && !res.headersSent) res.status(404).end(); });
    });
    return router;
}

module.exports = { createDeviceRouter, createPlayRouter, createPeopleRouter };
