const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('desktop history preserves local images/files without exposing hidden prompts', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-attachments-'));
    const previous = process.env.TOOLS_DESKTOP_AGENT_HOME;
    process.env.TOOLS_DESKTOP_AGENT_HOME = root;
    try {
        const dir = path.join(root, '.codex/sessions');
        await fs.mkdir(dir, { recursive: true });
        const file = path.join(dir, 'fixture.jsonl');
        const messages = [
            { role: 'user', content: [{ type: 'input_text', text: '# Files mentioned by the user:\n\n## report.pdf: /tmp/report.pdf\n\n## My request:\n看看附件\n<image name=[Image #1] path="/tmp/a &amp; b.png"></image>' }] },
            { role: 'user', content: [{ type: 'local_image', path: '/tmp/only.png' }] },
            { role: 'user', content: [{ type: 'input_text', text: '<environment_context>secret <image path="/tmp/hidden.png"></image></environment_context>' }] },
            { role: 'assistant', channel: 'final', content: [{ type: 'output_text', text: '已完成' }] },
            { role: 'user', content: [{ type: 'input_text', text: '<image name=[Image #2] path="https://example.com/test.png"></image>' }] }
        ];
        await fs.writeFile(file, messages.map(payload => JSON.stringify({ type: 'response_item', payload: { type: 'message', ...payload } })).join('\n'));
        const { items } = await require('../backend/models/desktop-agents/catalog').transcript({ provider: 'codex', file });
        assert.equal(items.length, 4);
        assert.equal(items[0].content, '看看附件');
        assert.deepEqual(items[0].attachments.map(x => x.path), ['/tmp/a & b.png', '/tmp/report.pdf']);
        assert.equal(items[1].attachments[0].path, '/tmp/only.png');
        assert.equal(items[2].content, '已完成');
        assert.equal(items[3].attachments, undefined);
        const project = path.join(root, '.claude/projects/fixture');
        await fs.mkdir(project, { recursive: true });
        await fs.writeFile(path.join(project, 'claude.jsonl'), JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Image: source: /tmp/claude.png]' }] } }));
        const claude = await require('../backend/models/desktop-agents/catalog').transcript({ provider: 'claudecode', nativeId: 'claude' });
        assert.equal(claude.items[0].attachments[0].path, '/tmp/claude.png');
    } finally {
        if (previous === undefined) delete process.env.TOOLS_DESKTOP_AGENT_HOME;
        else process.env.TOOLS_DESKTOP_AGENT_HOME = previous;
        await fs.rm(root, { recursive: true, force: true });
    }
});

test('Claude inline images become previewable local attachments on the correct message', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-image-history-'));
    const previous = process.env.TOOLS_DESKTOP_AGENT_HOME;
    process.env.TOOLS_DESKTOP_AGENT_HOME = root;
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=', 'base64');
    const block = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: image.toString('base64') } };
    let cached;
    try {
        const folder = path.join(root, '.claude/projects/fixture');
        await fs.mkdir(folder, { recursive: true });
        const events = [
            { type: 'user', uuid: 'u', message: { role: 'user', content: [{ type: 'text', text: '看这张图片' }, block] } },
            { type: 'assistant', uuid: 'a', message: { role: 'assistant', content: [block] } },
            { type: 'user', isMeta: true, message: { role: 'user', content: [block] } },
            { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: [block] }] } },
            { type: 'user', uuid: 'bad', message: { role: 'user', content: [{ type: 'text', text: '文字保留' }, { type:'image', source:{type:'base64',media_type:'image/png',data:'not-an-image'} }] } }
        ];
        await fs.writeFile(path.join(folder, 'images.jsonl'), events.map(e => JSON.stringify(e)).join('\n'));
        const catalog = require('../backend/models/desktop-agents/catalog');
        const session = { provider: 'claudecode', nativeId: 'images' };
        const first = await catalog.transcript(session), second = await catalog.transcript(session);
        assert.deepEqual(first.items.map(i => [i.id,i.role]), [['u','user'],['a','assistant'],['bad','user']]);
        cached = first.items[0].attachments[0].path;
        assert.deepEqual(await fs.readFile(cached), image);
        assert.equal(first.items[1].attachments[0].path, cached, 'identical bytes reuse a cache file, keeping the assistant role');
        assert.equal(second.items[0].attachments[0].path, cached, 'polls retain stable paths');
        assert.equal(first.items[2].attachments, undefined);
        assert.equal(JSON.stringify(first).includes(image.toString('base64')), false);
        const { materialize } = require('../backend/models/desktop-agents/inline-images');
        assert.equal(await materialize({type:'base64',media_type:'image/svg+xml',data:Buffer.from('<svg/>').toString('base64')}), null);
        assert.equal(await materialize({type:'base64',media_type:'image/jpeg',data:image.toString('base64')}), null);
    } finally {
        if (previous === undefined) delete process.env.TOOLS_DESKTOP_AGENT_HOME;
        else process.env.TOOLS_DESKTOP_AGENT_HOME = previous;
        await fs.rm(root, { recursive: true, force: true });
        if (cached) await fs.unlink(cached).catch(() => {});
    }
});

test('Claude SendUserFile deliveries and Read image tool results appear as assistant items', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-tool-images-'));
    const previous = process.env.TOOLS_DESKTOP_AGENT_HOME;
    process.env.TOOLS_DESKTOP_AGENT_HOME = root;
    const pngA = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=', 'base64');
    const pngB = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR42mP8z8AARAwMDAwAAgAB/0i9kQAAAABJRU5ErkJggg==', 'base64');
    const cachedPaths = [];
    try {
        const folder = path.join(root, '.claude/projects/fixture');
        await fs.mkdir(folder, { recursive: true });
        const events = [
            { type: 'user', uuid: 'u1', timestamp: '2026-12-31T11:30:00.000Z', message: { role: 'user', content: '发我二维码和图标条' } },
            // 1. SendUserFile with relative input resolved in toolUseResult.attachments
            {
                type: 'assistant', uuid: 'a-use-1', timestamp: '2026-12-31T11:31:00.000Z',
                message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_send_ok', name: 'SendUserFile', input: { files: ['scratch/pairing.png'], caption: '工程二维码，13:37 前有效。', display: 'render' } }] }
            },
            {
                type: 'user', uuid: 'send-ok', timestamp: '2026-12-31T11:31:01.000Z',
                message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_send_ok', content: '1 file delivered to user.' }] },
                toolUseResult: { caption: '工程二维码，13:37 前有效。', display: 'render', rendered_locally: true, attachments: [{ path: '/private/tmp/claude-test/pairing.png', isImage: true, media_type: 'image/png', pathValidated: true }] }
            },
            // 2. Failed SendUserFile (is_error: true) must be skipped
            {
                type: 'assistant', uuid: 'a-use-err', timestamp: '2026-12-31T11:31:10.000Z',
                message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_send_err', name: 'SendUserFile', input: { files: ['/tmp/missing.png'], caption: '不该出现' } }] }
            },
            {
                type: 'user', uuid: 'send-err', timestamp: '2026-12-31T11:31:11.000Z',
                message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_send_err', is_error: true, content: '<tool_use_error>Attachment does not exist</tool_use_error>' }] },
                toolUseResult: 'Error: Attachment does not exist'
            },
            // 3. Read image tool_result materializes raster bytes as assistant attachment with original filename
            {
                type: 'assistant', uuid: 'a-read', timestamp: '2026-12-31T11:32:00.000Z',
                message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_read_img', name: 'Read', input: { file_path: '/private/tmp/claude-test/logos.png' } }] }
            },
            {
                type: 'user', uuid: 'read-img', timestamp: '2026-12-31T11:32:01.000Z',
                message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_read_img', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: pngA.toString('base64') } }] }] },
                toolUseResult: { type: 'image', file: { base64: pngA.toString('base64'), type: 'image/png' } }
            },
            // 4. Browser MCP screenshot tool_result stays excluded (no Read / no toolUseResult.type === 'image')
            {
                type: 'assistant', uuid: 'a-browser', timestamp: '2026-12-31T11:32:10.000Z',
                message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_browser', name: 'mcp__Claude_Browser__computer', input: { action: 'screenshot' } }] }
            },
            {
                type: 'user', uuid: 'browser-shot', timestamp: '2026-12-31T11:32:11.000Z',
                message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_browser', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: pngB.toString('base64') } }] }] }
            },
            // 5. Window-truncated SendUserFile (tool_use before read window, only tool_result with rendered_locally: true)
            {
                type: 'user', uuid: 'send-tail', timestamp: '2026-12-31T11:33:00.000Z',
                message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_before_window', content: '1 file delivered.' }] },
                toolUseResult: { caption: '窗口外的交付', rendered_locally: true, attachments: [{ path: '/tmp/tail-preview.png', isImage: true }] }
            },
            { type: 'assistant', uuid: 'a-final', timestamp: '2026-12-31T11:33:10.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'DSL 不让用 map 生成子项。' }] } }
        ];
        await fs.writeFile(path.join(folder, 'tool-images.jsonl'), events.map(e => JSON.stringify(e)).join('\n'));
        const catalog = require('../backend/models/desktop-agents/catalog');
        const session = { provider: 'claudecode', nativeId: 'tool-images' };
        const first = await catalog.transcript(session);
        const second = await catalog.transcript(session);

        assert.deepEqual(
            first.items.map(i => [i.id, i.role, i.content]),
            [
                ['u1', 'user', '发我二维码和图标条'],
                ['send-ok', 'assistant', '工程二维码，13:37 前有效。'],
                ['read-img', 'assistant', ''],
                ['send-tail', 'assistant', '窗口外的交付'],
                ['a-final', 'assistant', 'DSL 不让用 map 生成子项。']
            ]
        );
        assert.deepEqual(first.items[1].attachments, [{ path: '/private/tmp/claude-test/pairing.png', name: 'pairing.png' }]);
        assert.equal(first.items[2].attachments.length, 1);
        assert.equal(first.items[2].attachments[0].name, 'logos.png');
        cachedPaths.push(first.items[2].attachments[0].path);
        assert.deepEqual(await fs.readFile(first.items[2].attachments[0].path), pngA);
        assert.equal(second.items[2].attachments[0].path, first.items[2].attachments[0].path, 'polls keep stable materialized paths');
        assert.deepEqual(first.items[3].attachments, [{ path: '/tmp/tail-preview.png', name: 'tail-preview.png' }]);
        assert.equal(JSON.stringify(first).includes(pngA.toString('base64')), false);
        assert.equal(JSON.stringify(first).includes(pngB.toString('base64')), false);
    } finally {
        if (previous === undefined) delete process.env.TOOLS_DESKTOP_AGENT_HOME;
        else process.env.TOOLS_DESKTOP_AGENT_HOME = previous;
        await fs.rm(root, { recursive: true, force: true });
        for (const p of cachedPaths) await fs.unlink(p).catch(() => {});
    }
});
