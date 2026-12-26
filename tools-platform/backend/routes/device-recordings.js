'use strict';
// 硬件设备的长录音：设备上传（钥匙鉴权）和网页播放（登录鉴权）。处理见 models/device-recordings.js，协议见 docs/device-voice.md。
const express = require('express');
const { runWithTenant } = require('../models/tenant-context');
const { readPcmBody } = require('./device');

const MAX_BLOCK = 64 * 1024;

/** 挂在登录鉴权之前：/api/device/recording */
function createDeviceRouter({ keys = require('../models/device-keys-repository'), recordings = require('../models/device-recordings') } = {}) {
    const router = express.Router();
    const route = work => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const body = await readPcmBody(req, MAX_BLOCK, '一次传得太多');
            const header = String(req.headers.authorization || '');
            const identity = await keys.authenticate(header.startsWith('Bearer ') ? header.slice(7).trim() : '');
            if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
            res.type('text/plain').send(await runWithTenant(identity.user.tenantId, () => work(req, identity, body)) || 'ok');
        } catch (error) {
            if (error.code === 'DEVICE_UPLOAD_ABORTED') return;
            if (!error.statusCode) console.error('[device] recording failed:', error.message);
            if (!res.headersSent) res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_RECORDING_ERROR', error: error.statusCode ? error.message : '保存录音失败' });
        }
    };
    router.post('/', route((req, { device, user }, body) => recordings.append({ id: req.query.id, at: /^\d{1,9}$/.test(req.query.at || '') ? Number(req.query.at) : NaN, body, device, user })));
    router.post('/finish', route((req, { device }) => recordings.finish({ id: req.query.id, deviceId: device.id, samples: Number(req.query.samples) || 0 })));
    return router;
}

/** 挂在登录鉴权之后：/api/device-recordings/:id，支持拖动进度（Range）。 */
function createPlayRouter({ recordings = require('../models/device-recordings') } = {}) {
    const router = express.Router();
    router.get('/:id', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            const found = req.user?.username ? await recordings.playable({ id: req.params.id, username: req.user.username }) : null;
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

module.exports = { createDeviceRouter, createPlayRouter };
