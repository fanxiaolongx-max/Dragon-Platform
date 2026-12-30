// 桌面批处理兜底：运行标签里真正下载完成的 CSV，补传给这次批处理的自动导入会话。
// 页面内的拦截（脚本里注入的上传）会因为站点刷新、登录跳转或站点安全策略而失效，
// 那时文件照样下载了，导入页却收不到。服务端按文件名去重：页面内已上传的不会重复。
'use strict';

const fs = require('fs');

const MAX_CSV_BYTES = 40 * 1024 * 1024;
const MAX_JSON_BYTES = 45 * 1024 * 1024;
const JSON_CHUNK_CHARS = 1024 * 1024;

// 与 UIVF12 下载拦截脚本里的解析保持一致，导入页拿到的行结构才相同
function parseCsvTable(text) {
    const normalized = String(text || '').replace(/^﻿/, '');
    const rows = [];
    let row = [], field = '', inQuotes = false;
    for (let i = 0; i < normalized.length; i++) {
        const ch = normalized[i];
        if (inQuotes) {
            if (ch === '"' && normalized[i + 1] === '"') { field += '"'; i++; }
            else if (ch === '"') inQuotes = false;
            else field += ch;
        } else if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
        else if (ch !== '\r') field += ch;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return {
        headers: (rows.shift() || []).map(header => String(header || '').trim()),
        values: rows.filter(values => values.some(value => String(value || '').trim() !== ''))
    };
}

function tableToRows({ headers, values }) {
    return values.map(row => {
        const record = {};
        headers.forEach((header, index) => { record[header || ('列' + (index + 1))] = row[index] !== undefined ? row[index] : ''; });
        return record;
    });
}

function pageOrigin(webContents) {
    try { return new URL(webContents.getURL()).origin; } catch { return ''; }
}

/** 监听运行标签的下载；返回停止函数，stop.settled() 等待已开始的补传结束 */
function forwardRunDownloads({ webContents, autoImport, baseUrl, post = (url, init) => fetch(url, init), onError = () => {} }) {
    const pending = new Set();
    const session = webContents && webContents.session;
    const stop = () => { if (session) session.removeListener('will-download', onDownload); };
    stop.settled = () => Promise.allSettled([...pending]);
    stop.received = new Set();   // 平台已经收下（或本来就有）的文件名
    if (!session || !autoImport || !baseUrl) return stop;
    const url = new URL(`/api/uiv-auto-import/${autoImport.sessionId}/datasets`, baseUrl);
    url.searchParams.set('token', autoImport.token);

    const extrasUrl = new URL(`/api/uiv-auto-import/${autoImport.sessionId}/extras`, baseUrl);
    extrasUrl.searchParams.set('token', autoImport.token);
    // 专题分析等附加 JSON：原文分块补传，服务端识别类型；页面内已上传的同名内容会被跳过
    async function forwardJson(file, name, origin) {
        const { size } = await fs.promises.stat(file);
        if (!size || size > MAX_JSON_BYTES) return false;
        const text = await fs.promises.readFile(file, 'utf8');
        try { if (JSON.parse(text)?.schema !== 'uivf12-topic-snapshot') return false; } catch { return false; }
        const clientUploadId = require('crypto').randomBytes(8).toString('hex');
        const parts = [];
        for (let start = 0; start < text.length;) {
            let end = Math.min(text.length, start + JSON_CHUNK_CHARS);
            const code = text.charCodeAt(end - 1);
            if (end < text.length && code >= 0xD800 && code <= 0xDBFF) end--;
            parts.push(text.slice(start, end));
            start = end;
        }
        for (let index = 0; index < parts.length; index++) {
            const response = await post(extrasUrl, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ kind: 'topic-snapshot', name, text: parts[index], clientUploadId, chunkIndex: index, chunkCount: parts.length, origin, fallback: true })
            });
            if (!response.ok) throw new Error('HTTP ' + response.status);
            if (index === 0 && (await response.clone().json().catch(() => ({}))).skipped) return true;
        }
        return true;
    }
    async function forward(file, name, origin) {
        const { size } = await fs.promises.stat(file);
        if (!size || size > MAX_CSV_BYTES) return false;
        const table = parseCsvTable(await fs.promises.readFile(file, 'utf8'));
        if (!table.values.length) return false;
        const response = await post(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name, rows: tableToRows(table), origin, fallback: true })
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return true;
    }
    function onDownload(_event, item, source) {
        if (source !== webContents) return;
        const name = item.getFilename();
        const isJson = /\.json$/i.test(name);
        if (!/\.csv$/i.test(name) && !isJson) return;
        const origin = pageOrigin(webContents);
        // 从开始下载就算进行中，settled() 才等得到最后还在写盘的文件
        const job = new Promise(resolve => item.once('done', (_doneEvent, state) => resolve(state)))
            .then(state => state === 'completed' && (isJson ? forwardJson : forward)(item.getSavePath(), name, origin))
            .then(accepted => { if (accepted) stop.received.add(name); })
            .catch(error => onError(name, error))
            .finally(() => pending.delete(job));
        pending.add(job);
    }
    session.on('will-download', onDownload);
    return stop;
}

module.exports = { forwardRunDownloads, parseCsvTable, tableToRows };
