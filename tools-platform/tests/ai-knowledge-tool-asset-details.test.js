const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-tool-asset-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
const customToolsRepo = require('../backend/models/custom-tools-repository');
const service = require('../backend/models/ai-knowledge-service');
customToolsRepo.getTool = async slug => (slug === 'demo' ? { slug } : null);

const toolsDir = customToolsRepo.getCustomToolsDir?.() || customToolsRepo.CUSTOM_TOOLS_DIR;
const write = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(toolsDir, file)), { recursive: true });
    fs.writeFileSync(path.join(toolsDir, file), content);
};
const prefix = 'backend/data/custom-tools/';
write('demo/assets/dialog.js', 'function openDialog() {\n  return 1;\n}\n');
write('demo/assets/logo.png', Buffer.from([0x89, 0x50, 0, 1]));
write('demo/empty.txt', '');
write('demo/.tool-manifest.json', '{"secret":1}');
write('unregistered/index.html', '<p>hidden</p>');
fs.writeFileSync(path.join(sandbox, 'outside.txt'), 'outside');
fs.symlinkSync(path.join(sandbox, 'outside.txt'), path.join(toolsDir, 'demo/link.txt'));

test('tool files missing from the knowledge index are read from disk', async () => {
    const item = await service.getDocumentDetails(`${prefix}demo/assets/dialog.js`);
    assert.equal(item.indexed, false);
    assert.equal(item.chunk_count, 1);
    assert.match(item.chunks[0].content, /function openDialog/);
    assert.equal('source' in item, false);
    assert.ok(item.size_bytes > 0 && item.mtime_ms > 0);
    const content = await service.getDocumentAnalysisContent(`${prefix}demo/assets/dialog.js`, { startLine: 2, endLine: 2 });
    assert.equal(content.content, '  return 1;');
});

test('files without text explain why there are no chunks', async () => {
    assert.equal((await service.getDocumentDetails(`${prefix}demo/assets/logo.png`)).notice, 'binary');
    assert.equal((await service.getDocumentDetails(`${prefix}demo/empty.txt`)).notice, 'empty');
});

test('only regular files inside registered tools can be read', async () => {
    for (const file of ['demo/missing.js', 'demo/.tool-manifest.json', 'demo/link.txt', 'demo/assets', 'demo/../unregistered/index.html', 'demo//assets/dialog.js', 'unregistered/index.html', 'demo']) {
        assert.equal(await service.getDocumentDetails(prefix + file), null, file);
        assert.equal(await service.getDocumentAnalysisContent(prefix + file), null, file);
    }
    assert.equal(await service.getDocumentDetails('backend/data/tools.db'), null);
});
