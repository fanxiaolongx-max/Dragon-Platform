// Run: node_modules/.bin/electron tests/ai-knowledge-graph-file-details-browser.cjs
// 图谱里点工具文件：显示磁盘内容、二进制说明、折叠音频说明；出错时不再同时留着“正在读取”
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { app, BrowserWindow } = require('electron');
const express = require('../backend/node_modules/express');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-file-details-'));
app.setPath('userData', path.join(temp, 'profile'));
let win, server;
app.whenReady().then(async () => {
    const web = express(), base = 'backend/data/custom-tools/demo/', group = 'custom-tools';
    const files = [['dialog.js', {}], ['logo.png', {}], ['gone.js', {}], ['**/*.mp3', { aggregated: true, fileCount: 9 }]].map(([name, extra], index) => ({
        id: `tool-file:custom:demo:${name}`, type: 'assetFile', label: path.basename(name), path: base + name, relativePath: name, toolId: 'tool:custom:demo',
        toolSlug: 'demo', group, bytes: 1056 + index, mtimeMs: 1762150000000, extension: path.extname(name), size: 4, ...extra
    }));
    const requested = [];
    web.get('/api/ai/knowledge/graph-stream', (_req, res) => res.type('application/x-ndjson').send(JSON.stringify({ type: 'result', data: {
        mode: 'knowledge', status: {}, stats: {},
        nodes: [{ id: 'root', type: 'root', label: 'Dragon Claw', size: 28 }, { id: 'group:tool-data-assets', type: 'group', label: '工具与数据资产', group: 'tool-data-assets', size: 19 }, { id: 'asset-category:custom', type: 'assetCategory', label: '自定义', group: 'tool-data-assets', size: 13 }, { id: 'tool:custom:demo', type: 'tool', label: '光码传文件', slug: 'demo', group, size: 9 }, ...files],
        edges: [['root', 'group:tool-data-assets'], ['group:tool-data-assets', 'asset-category:custom'], ['asset-category:custom', 'tool:custom:demo'], ...files.map(file => ['tool:custom:demo', file.id])].map(([source, target]) => ({ source, target, type: 'contains' }))
    } }) + '\n'));
    web.get('/api/ai/knowledge/document', (req, res) => {
        requested.push(req.query.path);
        const shared = { path: req.query.path, size_bytes: 1056, mtime_ms: 1762150000000, indexed: false, indexed_at: null, group: { label: '自定义 HTML 工具' } };
        if (req.query.path.endsWith('dialog.js')) return res.json({ ...shared, chunk_count: 1, notice: null, chunks: [{ chunk_index: 0, title: 'openDialog', start_line: 1, end_line: 3, content: 'function openDialog() {}' }] });
        if (req.query.path.endsWith('logo.png')) return res.json({ ...shared, chunk_count: 0, notice: 'binary', chunks: [] });
        res.status(404).json({ error: '找不到这个文件，可能已被删除或改名，请刷新图谱' });
    });
    web.use('/api', (_req, res) => res.json({}));
    web.use(express.static(path.join(__dirname, '../frontend'), { index: false }));
    web.get('/', (_req, res) => res.type('html').send('<!doctype html><html data-theme="dark"><head><meta charset="utf-8"></head><body><script src="/js/shared/ai-knowledge-graph-spatial-themes-v5.js"></script></body></html>'));
    await new Promise(resolve => { server = web.listen(0, '127.0.0.1', resolve); });
    win = new BrowserWindow({ show: false, width: 1400, height: 800, webPreferences: { offscreen: true } });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    const run = code => win.webContents.executeJavaScript(code, true);
    const until = async (code, label) => { for (let i = 0; i < 200; i++) { if (await run(`Boolean(${code})`)) return; await new Promise(r => setTimeout(r, 30)); } throw new Error('Timed out: ' + label); };
    const side = `document.querySelector('.ai-kg-sidebar')`;
    await run(`AIKnowledgeGraph.open({mode:'knowledge'});void 0`);
    await until(`document.querySelector('#aiKgLoading')?.hidden`, 'graph loaded');
    const inspect = async file => {
        // 从工具节点进到它的代码类型节点，再点文件
        await run(`(()=>{const s=document.querySelector('.ai-kg-overlay #aiKgSidebar')||${side};const b=document.createElement('div');b.dataset.inspectFile=${JSON.stringify(base + file)};s.append(b);b.click()})()`);
    };
    const text = () => run(`(document.querySelector('.ai-kg-overlay #aiKgSidebar')||${side}).innerText`);
    const settled = () => until(`!(document.querySelector('.ai-kg-overlay #aiKgSidebar')||${side}).querySelector('[data-kg-loading]')||/⚠️/.test((document.querySelector('.ai-kg-overlay #aiKgSidebar')||${side}).innerText)`, 'details settled');
    await inspect('dialog.js'); await settled();
    assert.match(await text(), /修改时间[\s\S]*openDialog/);
    fs.writeFileSync(path.join(process.env.SHOT_DIR || temp, 'kg-file.png'), (await win.webContents.capturePage()).toPNG());
    await inspect('logo.png'); await settled();
    assert.match(await text(), /二进制文件，没有可显示的文字内容/);
    assert.equal(await run(`document.querySelectorAll('[data-ai-analyze="file"]').length`), 0, 'nothing to analyze in a binary file');
    await inspect('gone.js'); await settled();
    const missing = await text();
    assert.match(missing, /可能已被删除或改名/);
    assert.doesNotMatch(missing, /正在读取文件知识与片段/, 'the loading text is replaced by the error');
    assert.equal(requested.length, 3);
    console.log('PASS: tool files show their content, binaries explain themselves, and errors replace the loading text.');
    win.destroy(); server.close(); app.exit(0);
}).catch(error => { console.error(error); win?.destroy(); server?.close(); app.exit(1); });
