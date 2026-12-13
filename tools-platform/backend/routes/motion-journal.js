const router = require('express').Router();
const crypto = require('node:crypto');
const journal = require('../models/motion-journal');
const distribution = require('../models/tool-distribution');

router.use(async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store');
        if (!await distribution.resolveTool('motion-journal', req.user)) return res.status(403).json({ code: 'FORBIDDEN', error: '工具未开放' });
        const cookieName = 'motion_journal_device';
        let device = String(req.headers.cookie || '').split(';').map(field => field.trim())
            .find(field => field.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
        if (!/^[a-f0-9]{64}$/.test(device || '')) {
            if (req.method !== 'GET') return res.status(428).json({ code: 'DEVICE_REQUIRED', error: '请启用 Cookie 并重新打开手记' });
            device = crypto.randomBytes(32).toString('hex');
            res.cookie(cookieName, device, {
                httpOnly: true, sameSite: 'strict', secure: req.secure,
                path: '/api/motion-journal', maxAge: 365 * 86400000
            });
        }
        req.journalOwner = crypto.createHash('sha256')
            .update(JSON.stringify([req.user?.username ?? null, device])).digest('hex');
        next();
    } catch (error) { next(error); }
});
router.get('/', async (req, res, next) => {
    try {
        const { start, end } = req.query;
        if (!journal.validDay(start) || !journal.validDay(end) || start > end || Date.parse(end) - Date.parse(start) > 6 * 86400000)
            return res.status(400).json({ code: 'INVALID_RANGE', error: '请选择一周内的日期' });
        res.json(await journal.week(req.journalOwner, start, end));
    } catch (error) { next(error); }
});
router.get('/hints', async (req, res, next) => {
    try {
        const {day, exercise} = req.query;
        if (!journal.validDay(day) || (exercise !== undefined && (typeof exercise !== 'string' || exercise.length>120)))
            return res.status(400).json({code:'INVALID_ENTRY', error:'记录查询无效'});
        res.json(await journal.hints(req.journalOwner, day, exercise));
    } catch(error) { next(error); }
});
router.post('/membership/visit', async (req,res,next)=>{
    try {
        const day=req.body?.day;
        if(!journal.validDay(day))return res.status(400).json({code:'INVALID_DAY'});
        res.json(await journal.membership(req.journalOwner,{day}));
    } catch(error){next(error);}
});
router.put('/membership', async (req,res,next)=>{
    try {
        const tier=req.body?.tier;
        if(!['basic','premium'].includes(tier))return res.status(400).json({code:'INVALID_TIER'});
        res.json(await journal.membership(req.journalOwner,{tier}));
    } catch(error){next(error);}
});
router.get('/studio', async (req, res, next) => {
    try { res.json({ ...await journal.readStudio(req.journalOwner), scope: req.journalOwner, tier:(await journal.membership(req.journalOwner)).tier }); }
    catch (error) { next(error); }
});
router.put('/studio', async (req, res, next) => {
    try {
        const { scope, revision, values } = req.body || {};
        if (scope !== req.journalOwner) return res.status(409).json({ code: 'SCOPE_CHANGED', error: '记录空间已切换' });
        if (!Number.isSafeInteger(revision) || revision < 0 || !values || typeof values !== 'object' || Array.isArray(values)
            || Object.keys(values).length > 40 || !Object.entries(values).every(([key, value]) => /^apex_[a-z0-9_]{1,50}$/.test(key) && typeof value === 'string')
            || Buffer.byteLength(JSON.stringify(values)) > 5 * 1024 * 1024)
            return res.status(400).json({ code: 'INVALID_STUDIO', error: '工作台记录无效或过大' });
        const updated = await journal.writeStudio(scope, revision, values);
        if (!updated) return res.status(409).json({ code: 'REVISION_CONFLICT', error: '另一页面已更新记录' });
        res.json({ revision: updated });
    } catch (error) { next(error); }
});
router.post('/transfers', async (req, res, next) => {
    try {
        const payload=req.body?.payload;
        if(req.body?.scope!==req.journalOwner || payload?.schema!=='apex_full_sync_v2' || Buffer.byteLength(JSON.stringify(payload))>5*1024*1024)
            return res.status(400).json({code:'INVALID_TRANSFER', error:'同步包无效或过大'});
        const token=crypto.randomBytes(24).toString('hex');
        await journal.offer(req.journalOwner,crypto.createHash('sha256').update(token).digest('hex'),payload);
        res.json({token});
    } catch(error) { next(error); }
});
router.post('/receive', async (req, res, next) => {
    try {
        const token=req.body?.token;
        if(typeof token!=='string' || !/^[a-f0-9]{48}$/.test(token)) return res.status(400).json({code:'INVALID_TRANSFER',error:'传送码无效'});
        const payload=await journal.receive(crypto.createHash('sha256').update(token).digest('hex'));
        if(!payload) return res.status(404).json({code:'TRANSFER_EXPIRED',error:'传送链接已过期或已领取'});
        res.json(payload);
    } catch(error) { next(error); }
});
router.put('/:day', async (req, res, next) => {
    try {
        const { revision, entry } = req.body || {};
        if (!journal.validDay(req.params.day) || !Number.isSafeInteger(revision) || revision < 0 || !journal.validEntry(entry))
            return res.status(400).json({ code: 'INVALID_ENTRY', error: '记录无效' });
        const updated = await journal.save(req.journalOwner, req.params.day, revision, entry);
        if (!updated) return res.status(409).json({ code: 'REVISION_CONFLICT', error: '记录已在其他页面更新' });
        res.json({ revision: updated });
    } catch (error) { next(error); }
});
module.exports = router;
