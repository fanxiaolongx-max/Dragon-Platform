'use strict';
// 硬件设备的小应用：下载应用、取数据、放声音。挂在登录鉴权之前：/api/device/apps，用设备钥匙鉴权。
// 内容见 models/device-apps.js 和 device-app-data.js，协议见 docs/device-voice.md。
const express = require('express');
const store = require('../models/device-apps');
const { hashKey } = require('../models/device-keys-repository');
const { runWithTenant } = require('../models/tenant-context');
const { fishStreamPcm } = require('./device');
const { deviceRoute, playing } = require('./device-library');

const TEXT_MAX = 6144;   // 设备一次最多放这么多进内存

function createDeviceRouter({ keys = require('../models/device-keys-repository'), data = require('../models/device-app-data'), tv = require('../models/device-tv'), desk = require('../models/device-desk'), streamTts = fishStreamPcm, audio = require('../models/device-book-audio').createBookAudio(), tvRemote = require('../models/device-tv-remote').shared, tvEar = require('../models/device-tv-ear').shared } = {}) {
    const router = express.Router();
    const route = deviceRoute(keys);
    router.get('/', route(async ({ req, res, username }) => {
        const text = await store.manifestText({ keyHash: hashKey(String(req.headers.authorization).slice(7).trim()), nonce: req.query.nonce, abi: req.query.abi, catalog: abi => desk.catalog(username, abi, req.query.desk === '1') });
        if (!text) return res.status(404).json({ code: 'APPS_NONE', error: '还没有给这个版本的固件发布应用' });
        res.type('text/plain').send(text);
    }));
    router.get('/image', route(async ({ req, res, username }) => {
        const image = await store.image(req.query.sha256) || await desk.image(username, req.query.sha256);
        if (!image) return res.status(404).json({ code: 'APP_UNKNOWN', error: '没有这个应用' });
        res.type('application/octet-stream').send(image);
    }));
    router.get('/data/:id', route(async ({ req, res, device, username }) => {
        const own = req.params.id === 'tv' && await tv.settings(username);
        const text = own ? await tv.listFor(device.id, { ...own, often: own.often && req.query.often === '1' }) : await data.read(req.params.id, req.query);
        if (text === null) return res.status(404).json({ code: 'APP_DATA_UNKNOWN', error: '这个应用没有数据' });
        if (Buffer.byteLength(text) > TEXT_MAX) throw new Error(`${req.params.id} 的数据太长`);
        res.type('text/plain').send(text);
    }));
    router.get('/play/:id', route(async context => {
        const { req, res, device, user, username, controller } = context, { signal } = controller;
        const fail = (code, error) => res.status(404).json({ code, error });
        if (req.params.id === 'radio') {
            if (!data.station(req.query.id)) return fail('STATION_UNKNOWN', '没有这个电台');
            await playing(context, async out => {
                const leave = device.web ? null : tvRemote.listen(device.id, req.query.id);
                try { await data.radio({ id: req.query.id, owner: device.id, signal, onPcm: out.musicAudio }); }
                finally { leave?.(); }
            });
        } else if (req.params.id === 'tv') {
            const { channels } = await tv.settings(username);
            if (!tv.channel(req.query.id, channels)) return fail('CHANNEL_UNKNOWN', '没有这个频道');
            await playing(context, async out => {
                const leave = device.web ? () => {} : tvRemote.sit(device.id, req.query.id, req.query.rc === '1' ? text => out.write('C', text) : null);
                const ear = device.web ? null : tvEar.listen(device.id, req.query.id, { far: req.secure });
                try { await tv.play({ id: req.query.id, channels, owner: device.id, level: req.query.level, version: Number(req.query.v) || 1, signal, out, heard: ear?.sound }); } finally { leave(); ear?.end(); }
            });
        } else if (req.params.id === 'noise') {
            if (!data.NOISES.includes(req.query.kind)) return fail('NOISE_UNKNOWN', '没有这种声音');
            await playing(context, out => data.noise({ kind: req.query.kind, signal, onPcm: out.musicAudio }));
        } else if (req.params.id === 'poem' || req.params.id === 'words') {
            const synth = ({ text, signal: stop, onPcm }) => runWithTenant(user.tenantId, () => streamTts({ text, user, signal: stop, onPcm, voiceId: device.voiceId }));
            const speech = req.params.id === 'poem' ? data.poemSpeech : data.wordSpeech, up = data.createUpsampler();
            await playing(context, out => audio.speak({ text: speech(req.query.at), voiceId: device.voiceId, synth, signal, onPcm: pcm => out.audio(up(pcm)) }));
            // 多半接着看下一个词：先合成好，翻过来马上就能听到
            if (req.params.id === 'words' && !signal.aborted) audio.prepare({ text: speech(Number(req.query.at) + 1), voiceId: device.voiceId, synth }).catch(error => console.warn('[device] word audio not prepared:', error.message));
        } else {
            fail('APP_SOUND_UNKNOWN', '这个应用没有声音');
        }
    }));
    return router;
}

module.exports = { createDeviceRouter };
