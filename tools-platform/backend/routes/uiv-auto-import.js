/**
 * UIVF12 自动导入临时会话
 *
 * 不接收/保存原始 CSV 文件。目标站点脚本在浏览器端把下载前的 CSV Blob
 * 解析为结构化 rows 后，仅上传 { name, rows }，/sla 页面再用这些 rows
 * 复用现有智能分流渲染链路。
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ensureDataDir, getDataDir } = require('../models/store');
const { DEFAULT_TENANT_ID } = require('../models/tenant-context');
const captureExtras = require('../models/uiv-capture-extras');

const router = express.Router();
const SESSION_TTL_MS = 48 * 60 * 60 * 1000;
let lastCleanupAt = 0;

// 抓取页的上传不带登录（挂在租户中间件之前），会话固定放在默认数据目录；
// 登录后的归档请求也要从这里读，所以不能按当前租户取目录。
function getRootDir() {
    ensureDataDir(DEFAULT_TENANT_ID);
    const root = path.join(getDataDir(DEFAULT_TENANT_ID), 'tmp/uiv-auto-import');
    fs.mkdirSync(root, { recursive: true });
    cleanupOldSessions(root);
    return root;
}

function cleanupOldSessions(root) {
    const now = Date.now();
    if (now - lastCleanupAt < 60 * 60 * 1000) return;
    lastCleanupAt = now;
    try {
        fs.readdirSync(root, { withFileTypes: true })
            .filter(entry => entry.isDirectory())
            .forEach(entry => {
                const sessionDir = path.join(root, entry.name);
                const meta = readMeta(sessionDir);
                const ts = Date.parse(meta?.updatedAt || meta?.createdAt || '');
                if (ts && now - ts > SESSION_TTL_MS) {
                    fs.rmSync(sessionDir, { recursive: true, force: true });
                }
            });
    } catch (e) {
        console.warn('[UIV AUTO IMPORT] cleanup failed:', e.message);
    }
}

function isSafeId(value) {
    return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
}

function safeName(name) {
    const cleaned = String(name || 'uivf12_capture.csv')
        .replace(/[\\/:*?"<>|\r\n]+/g, '_')
        .replace(/^\.+/, '')
        .slice(0, 160);
    return cleaned || 'uivf12_capture.csv';
}

function getSessionDir(sessionId) {
    if (!isSafeId(sessionId)) return '';
    return path.join(getRootDir(), sessionId);
}

function getMetaPath(sessionDir) {
    return path.join(sessionDir, 'meta.json');
}

function readMeta(sessionDir) {
    try {
        return JSON.parse(fs.readFileSync(getMetaPath(sessionDir), 'utf8'));
    } catch (e) {
        return null;
    }
}

function writeMeta(sessionDir, meta) {
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(getMetaPath(sessionDir), JSON.stringify(meta, null, 2), 'utf8');
}

function getDatasetsDir(sessionDir) {
    const dir = path.join(sessionDir, 'datasets');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function writeDatasetChunk(sessionDir, dataset, rows, chunkIndex) {
    const chunkName = `${dataset.id}-${String((dataset.chunks || []).length).padStart(5, '0')}.json`;
    const chunkPath = path.join(getDatasetsDir(sessionDir), chunkName);
    fs.writeFileSync(chunkPath, JSON.stringify(rows), 'utf8');
    dataset.chunks = Array.isArray(dataset.chunks) ? dataset.chunks : [];
    dataset.chunks.push({
        file: chunkName,
        rowCount: rows.length,
        chunkIndex: Number.isFinite(chunkIndex) ? chunkIndex : undefined
    });
}

function readDatasetRows(sessionDir, dataset) {
    if (Array.isArray(dataset && dataset.rows)) return dataset.rows;
    const chunks = Array.isArray(dataset && dataset.chunks) ? dataset.chunks : [];
    const rows = [];
    chunks.forEach(chunk => {
        const file = String(chunk && chunk.file || '');
        if (!/^[a-f0-9]{16}-\d{5}\.json$/.test(file)) return;
        const chunkPath = path.join(getDatasetsDir(sessionDir), file);
        try {
            const parsed = JSON.parse(fs.readFileSync(chunkPath, 'utf8'));
            if (Array.isArray(parsed)) rows.push(...parsed);
        } catch (e) {
            console.warn('[UIV AUTO IMPORT] failed to read dataset chunk:', file, e.message);
        }
    });
    return rows;
}

function timingSafeEqualText(a, b) {
    const left = Buffer.from(String(a || ''));
    const right = Buffer.from(String(b || ''));
    if (left.length !== right.length) return false;
    return crypto.timingSafeEqual(left, right);
}

function assertSessionAccess(req, res) {
    const sessionId = req.params.sessionId;
    const token = String(req.query.token || req.body?.token || '');
    if (!isSafeId(sessionId) || !isSafeId(token)) {
        res.status(400).json({ error: '自动导入会话参数无效' });
        return null;
    }
    const sessionDir = getSessionDir(sessionId);
    const meta = readMeta(sessionDir);
    if (meta && !timingSafeEqualText(meta.token, token)) {
        res.status(403).json({ error: '自动导入会话 token 不匹配' });
        return null;
    }
    return { sessionId, token, sessionDir, meta };
}

function normalizeRows(rows) {
    if (!Array.isArray(rows)) return [];
    return rows
        .filter(row => row && typeof row === 'object' && !Array.isArray(row))
        .map(row => ({ ...row }));
}

function upsertDataset(meta, body, rows, now, sessionDir) {
    const clientUploadId = String(body?.clientUploadId || '');
    const append = !!body?.append && clientUploadId;
    const chunkIndex = Number(body?.chunkIndex);
    meta.datasets = Array.isArray(meta.datasets) ? meta.datasets : [];

    let dataset = append
        ? meta.datasets.find(item => item && item.clientUploadId === clientUploadId)
        : null;
    // 桌面端会把真实下载完成的文件再补传一次（fallback）。同名文件页面内已经上传过就跳过；
    // 反过来补传先到、页面内上传后到时，以页面内的为准替换掉补传的那份。
    if (!dataset && !append) {
        const name = safeName(body?.name);
        const sameName = meta.datasets.filter(item => item && item.name === name);
        if (body?.fallback === true && sameName.length) return { dataset: sameName[0], skipped: true };
        sameName.filter(item => item.fallback).forEach(item => {
            (item.chunks || []).forEach(chunk => {
                const file = String(chunk && chunk.file || '');
                if (/^[a-f0-9]{16}-\d{5}\.json$/.test(file)) fs.rmSync(path.join(getDatasetsDir(sessionDir), file), { force: true });
            });
            meta.datasets.splice(meta.datasets.indexOf(item), 1);
        });
    }
    if (!dataset) {
        dataset = {
            id: crypto.randomBytes(8).toString('hex'),
            clientUploadId: clientUploadId || undefined,
            name: safeName(body?.name),
            chunks: [],
            rowCount: 0,
            uploadedAt: now,
            fallback: body?.fallback === true || undefined
        };
        meta.datasets.push(dataset);
    }

    if (Array.isArray(dataset.rows) && dataset.rows.length) {
        writeDatasetChunk(sessionDir, dataset, dataset.rows);
        delete dataset.rows;
    }
    dataset.chunks = Array.isArray(dataset.chunks) ? dataset.chunks : [];
    const duplicateChunk = append && Number.isFinite(chunkIndex) && dataset.chunks.some(chunk => Number(chunk && chunk.chunkIndex) === chunkIndex);
    if (!duplicateChunk) {
        writeDatasetChunk(sessionDir, dataset, rows, chunkIndex);
        dataset.rowCount = Number(dataset.rowCount || 0) + rows.length;
    }
    dataset.uploadedAt = dataset.uploadedAt || now;
    dataset.updatedAt = now;
    return { dataset };
}

router.post('/:sessionId/datasets', (req, res) => {
    try {
        const access = assertSessionAccess(req, res);
        if (!access) return;
        if (access.meta?.importStatus === 'completed') return res.status(409).json({ error: '自动导入已完成' });
        const rows = normalizeRows(req.body?.rows);
        if (!rows.length) return res.status(400).json({ error: '缺少结构化 rows 数据' });

        const now = new Date().toISOString();
        const sessionDir = access.sessionDir;
        const latestMeta = readMeta(sessionDir);
        const meta = latestMeta || access.meta || {
            id: access.sessionId,
            token: access.token,
            createdAt: now,
            datasets: []
        };
        meta.updatedAt = now;
        meta.origin = req.body?.origin || meta.origin || '';
        meta.groupName = req.body?.groupName || meta.groupName || '';
        const { dataset, skipped } = upsertDataset(meta, req.body, rows, now, sessionDir);
        writeMeta(sessionDir, meta);

        res.json({
            success: true,
            sessionId: access.sessionId,
            skipped: !!skipped,
            dataset: { id: dataset.id, name: dataset.name, rowCount: dataset.rowCount, uploadedAt: dataset.uploadedAt, updatedAt: dataset.updatedAt },
            count: meta.datasets.length
        });
    } catch (err) {
        console.error('[UIV AUTO IMPORT] dataset upload failed:', err);
        res.status(500).json({ error: err.message || '自动导入结构化数据暂存失败' });
    }
});

// ── 附加抓取内容（专题分析 JSON 等）──────────────────────────────
// 不是表格，不进 CSV 分流：分块暂存原文，等数据导入页处理会话时按 kind 分流到各自数据库。
const MAX_EXTRA_BYTES = 45 * 1024 * 1024;
const MAX_EXTRA_CHUNKS = 400;

function getExtrasDir(sessionDir) {
    const dir = path.join(sessionDir, 'extras');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function extraPartPath(sessionDir, extraId, index) {
    return path.join(getExtrasDir(sessionDir), `${extraId}-${String(index).padStart(5, '0')}.part`);
}

function extraPayloadPath(sessionDir, extraId) {
    return path.join(getExtrasDir(sessionDir), `${extraId}.json`);
}

function publicExtra(extra) {
    return {
        id: extra.id,
        kind: extra.kind,
        label: extra.label,
        name: extra.name,
        bytes: extra.bytes || 0,
        status: extra.status,
        uploadedAt: extra.uploadedAt,
        result: extra.result || null,
        error: extra.error || ''
    };
}

router.post('/:sessionId/extras', (req, res) => {
    try {
        const access = assertSessionAccess(req, res);
        if (!access) return;
        if (access.meta?.importStatus === 'completed') return res.status(409).json({ error: '自动导入已完成' });
        const body = req.body || {};
        const text = typeof body.text === 'string' ? body.text : '';
        const chunkCount = Math.floor(Number(body.chunkCount) || 1);
        const chunkIndex = Math.floor(Number(body.chunkIndex) || 0);
        const clientUploadId = String(body.clientUploadId || '');
        if (!text) return res.status(400).json({ error: '缺少附加内容' });
        if (!/^[a-f0-9]{16}$/.test(clientUploadId)) return res.status(400).json({ error: '附加内容上传 ID 无效' });
        if (chunkCount < 1 || chunkCount > MAX_EXTRA_CHUNKS || chunkIndex < 0 || chunkIndex >= chunkCount) return res.status(400).json({ error: '附加内容分块参数无效' });

        const now = new Date().toISOString();
        const sessionDir = access.sessionDir;
        const meta = readMeta(sessionDir) || access.meta || { id: access.sessionId, token: access.token, createdAt: now, datasets: [] };
        meta.updatedAt = now;
        meta.origin = body.origin || meta.origin || '';
        meta.groupName = body.groupName || meta.groupName || '';
        meta.extras = Array.isArray(meta.extras) ? meta.extras : [];
        const name = safeName(body.name || 'uivf12_capture.json');
        let extra = meta.extras.find(item => item && item.clientUploadId === clientUploadId);
        if (!extra) {
            // 桌面端补传（fallback）晚于页面内上传时，同名内容已经在了就跳过
            if (body.fallback === true && meta.extras.some(item => item && item.name === name && item.status !== 'failed')) {
                return res.json({ success: true, skipped: true, sessionId: access.sessionId });
            }
            if (body.fallback === true) meta.extras = meta.extras.filter(item => !(item && item.name === name && item.status === 'failed'));
            extra = { id: clientUploadId, clientUploadId, kind: String(body.kind || '').slice(0, 60), name, chunkCount, received: [], bytes: 0, status: 'uploading', uploadedAt: now };
            meta.extras.push(extra);
        }
        if (extra.status !== 'uploading') return res.json({ success: true, skipped: true, sessionId: access.sessionId, extra: publicExtra(extra) });
        if (!extra.received.includes(chunkIndex)) {
            extra.bytes += Buffer.byteLength(text, 'utf8');
            if (extra.bytes > MAX_EXTRA_BYTES) {
                extra.status = 'failed';
                extra.error = '附加内容超过 45MB 上限';
            } else {
                fs.writeFileSync(extraPartPath(sessionDir, extra.id, chunkIndex), text, 'utf8');
                extra.received.push(chunkIndex);
            }
        }
        if (extra.status === 'uploading' && extra.received.length >= extra.chunkCount) {
            const parts = [];
            for (let index = 0; index < extra.chunkCount; index++) {
                const partPath = extraPartPath(sessionDir, extra.id, index);
                parts.push(fs.readFileSync(partPath, 'utf8'));
            }
            for (let index = 0; index < extra.chunkCount; index++) fs.rmSync(extraPartPath(sessionDir, extra.id, index), { force: true });
            const fullText = parts.join('');
            try {
                const payload = JSON.parse(fullText);
                const kind = captureExtras.resolveKind(extra.kind, payload);
                if (!kind) throw new Error('无法识别的附加抓取内容');
                fs.writeFileSync(extraPayloadPath(sessionDir, extra.id), fullText, 'utf8');
                extra.kind = kind;
                extra.label = captureExtras.describeKind(kind).label;
                extra.status = 'staged';
            } catch (error) {
                extra.status = 'failed';
                extra.error = error.message || '附加内容解析失败';
            }
            extra.received = [];
        }
        extra.updatedAt = now;
        writeMeta(sessionDir, meta);
        if (extra.status === 'failed') return res.status(400).json({ error: extra.error, extra: publicExtra(extra) });
        res.json({ success: true, sessionId: access.sessionId, complete: extra.status === 'staged', extra: publicExtra(extra), dataset: { name: extra.name } });
    } catch (err) {
        console.error('[UIV AUTO IMPORT] extra upload failed:', err);
        res.status(500).json({ error: err.message || '附加内容暂存失败' });
    }
});

router.get('/:sessionId/status', (req, res) => {
    const access = assertSessionAccess(req, res);
    if (!access) return;
    if (!access.meta) return res.sendStatus(404);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: access.meta.importStatus || 'staged' });
});

router.post('/:sessionId/status', (req, res) => {
    const access = assertSessionAccess(req, res);
    if (!access) return;
    if (!access.meta) return res.sendStatus(404);
    const status = req.body?.status;
    if (!['processing', 'completed', 'failed', 'skipped'].includes(status)) return res.sendStatus(400);
    if (access.meta.importStatus !== 'completed') {
        access.meta.importStatus = status;
        access.meta.updatedAt = new Date().toISOString();
        if (status === 'completed') access.meta.datasets = [];
        writeMeta(access.sessionDir, access.meta);
        if (status === 'completed') {
            fs.rmSync(path.join(access.sessionDir, 'datasets'), { recursive: true, force: true });
            fs.rmSync(path.join(access.sessionDir, 'extras'), { recursive: true, force: true });
        }
    }
    res.json({ status: access.meta.importStatus });
});

router.get('/:sessionId', (req, res) => {
    const access = assertSessionAccess(req, res);
    if (!access) return;
    if (!access.meta) return res.status(404).json({ error: '自动导入会话不存在或已过期' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
        importStatus: access.meta.importStatus || 'staged',
        id: access.meta.id,
        createdAt: access.meta.createdAt,
        updatedAt: access.meta.updatedAt,
        origin: access.meta.origin || '',
        groupName: access.meta.groupName || '',
        datasets: (access.meta.datasets || []).map(dataset => ({
            id: dataset.id,
            name: dataset.name,
            rowCount: dataset.rowCount,
            uploadedAt: dataset.uploadedAt,
            // rows=0：只要清单，行数据由页面逐个数据集读取（可显示进度，也不必一次解析整批）
            ...(req.query.rows === '0' ? {} : { rows: readDatasetRows(access.sessionDir, dataset) })
        })),
        extras: (access.meta.extras || []).filter(extra => extra && extra.status !== 'uploading').map(publicExtra)
    });
});

router.get('/:sessionId/datasets/:datasetId', (req, res) => {
    const access = assertSessionAccess(req, res);
    if (!access) return;
    const dataset = access.meta && (access.meta.datasets || []).find(item => item.id === req.params.datasetId);
    if (!dataset) return res.status(404).json({ error: '自动导入数据集不存在或已过期' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ id: dataset.id, name: dataset.name, rows: readDatasetRows(access.sessionDir, dataset) });
});

/** 供服务端直接归档：校验 token 后返回会话里的全部数据集（含行） */
function readSession(sessionId, token) {
    if (!isSafeId(sessionId) || !isSafeId(token)) return null;
    const sessionDir = getSessionDir(sessionId);
    const meta = readMeta(sessionDir);
    if (!meta || !timingSafeEqualText(meta.token, token)) return null;
    return { ...meta, datasets: (meta.datasets || []).map(dataset => ({ id: dataset.id, name: dataset.name, rows: readDatasetRows(sessionDir, dataset) })) };
}

/**
 * 供已登录的数据导入流程调用：把会话里已暂存的附加内容按 kind 分流导入到目标库。
 * 在登录后的请求里执行，写入的是当前团队空间；导入过的条目会记住结果，重复调用不会重复写入。
 */
async function importSessionExtras(sessionId, token, options = {}) {
    if (!isSafeId(sessionId) || !isSafeId(token)) return null;
    const sessionDir = getSessionDir(sessionId);
    const meta = readMeta(sessionDir);
    if (!meta || !timingSafeEqualText(meta.token, token)) return null;
    const extras = Array.isArray(meta.extras) ? meta.extras : [];
    const results = [];
    for (const extra of extras) {
        if (!extra || extra.status === 'uploading') continue;
        if (extra.status === 'staged') {
            try {
                const payload = JSON.parse(fs.readFileSync(extraPayloadPath(sessionDir, extra.id), 'utf8'));
                extra.result = await (options.importExtra || captureExtras.importExtra)(extra.kind, payload, { name: extra.name.replace(/\.json$/i, '') });
                extra.status = 'imported';
                fs.rmSync(extraPayloadPath(sessionDir, extra.id), { force: true });
            } catch (error) {
                extra.status = 'failed';
                extra.error = error.message || '附加内容导入失败';
            }
            extra.updatedAt = new Date().toISOString();
        }
        results.push(publicExtra(extra));
    }
    if (extras.length) {
        // 导入期间抓取页仍可能在追加数据集：以磁盘上最新的会话为准，只更新附加内容
        const latest = readMeta(sessionDir) || meta;
        const updated = new Map(extras.map(extra => [extra && extra.id, extra]));
        latest.extras = (Array.isArray(latest.extras) ? latest.extras : extras).map(extra => updated.get(extra && extra.id) || extra);
        writeMeta(sessionDir, latest);
    }
    return results;
}

/** 导入完成后删掉临时会话，不必等 48 小时过期 */
function removeSession(sessionId, token) {
    if (!readSession(sessionId, token)) return false;
    fs.rmSync(getSessionDir(sessionId), { recursive: true, force: true });
    return true;
}

router.delete('/:sessionId', (req, res) => {
    const access = assertSessionAccess(req, res);
    if (!access) return;
    res.json({ success: removeSession(access.sessionId, access.token) });
});

module.exports = router;
module.exports.readSession = readSession;
module.exports.removeSession = removeSession;
module.exports.importSessionExtras = importSessionExtras;
