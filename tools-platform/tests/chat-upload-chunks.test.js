const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const chunks = require('../backend/models/chat-upload-chunks');
const { runWithTenant } = require('../backend/models/tenant-context');

// 模拟网页侧：gzip → base64 → 切成 <500KB 的小包。
function encode(buffer, { gzip = true } = {}) {
    const bytes = gzip ? zlib.gzipSync(buffer) : buffer;
    const base64 = bytes.toString('base64');
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const size = 360 * 1000;
    const parts = [];
    for (let i = 0; i < base64.length; i += size) parts.push(base64.slice(i, i + size));
    return { parts: parts.length ? parts : [''], gzip, sha256 };
}

function uploadId() { return crypto.randomBytes(16).toString('hex'); }

test('chunked upload reassembles, decompresses and verifies a large file', () => {
    runWithTenant('default', () => {
        const original = crypto.randomBytes(2 * 1024 * 1024); // 2MB → 多个分块
        const { parts, gzip, sha256 } = encode(original);
        assert.ok(parts.length > 1, 'splits into several packets');
        const id = uploadId();
        let progress;
        parts.forEach((data, index) => {
            progress = chunks.receive(index === 0
                ? { uploadId: id, index, total: parts.length, data, name: 'big.bin', gzip, sha256 }
                : { uploadId: id, index, data }, 'alice');
            assert.ok(parts[index].length <= 500 * 1000, 'each packet stays under 500KB');
        });
        assert.equal(progress.done, true);
        const file = chunks.assemble(id, 'alice');
        assert.equal(file.originalname, 'big.bin');
        assert.ok(original.equals(file.buffer), 'restored bytes match the original');
    });
});

test('works without gzip when the browser lacks CompressionStream', () => {
    runWithTenant('default', () => {
        const original = Buffer.from('纯文本附件内容'.repeat(10), 'utf8');
        const { parts, gzip, sha256 } = encode(original, { gzip: false });
        const id = uploadId();
        chunks.receive({ uploadId: id, index: 0, total: parts.length, data: parts[0], name: 'a.txt', gzip, sha256 }, 'bob');
        assert.ok(original.equals(chunks.assemble(id, 'bob').buffer));
    });
});

test('rejects a corrupted packet via the sha256 check', () => {
    runWithTenant('default', () => {
        const { parts, gzip, sha256 } = encode(Buffer.from('hello world'));
        const id = uploadId();
        const tampered = ('A' + parts[0].slice(1)) || 'AA==';
        chunks.receive({ uploadId: id, index: 0, total: 1, data: tampered, name: 'x.txt', gzip, sha256 }, 'alice');
        assert.throws(() => chunks.assemble(id, 'alice'), /校验失败/);
    });
});

test('another user and another tenant cannot touch the session', () => {
    runWithTenant('default', () => {
        const { parts, gzip, sha256 } = encode(Buffer.from('secret'));
        const id = uploadId();
        chunks.receive({ uploadId: id, index: 0, total: 1, data: parts[0], name: 's.txt', gzip, sha256 }, 'alice');
        assert.throws(() => chunks.assemble(id, 'mallory'), /不存在或已过期/);
    });
    runWithTenant('other', () => assert.throws(() => chunks.assemble('0'.repeat(32), 'alice'), /不存在或已过期/));
});

test('refuses an oversized packet and an over-limit decompressed file', () => {
    runWithTenant('default', () => {
        assert.throws(() => chunks.receive({ uploadId: uploadId(), index: 0, total: 1, data: 'A'.repeat(500 * 1000 + 4), name: 'big', gzip: false, sha256: 'a'.repeat(64) }, 'alice'), /过大/);
        // 一个能高度压缩、解压后超 20MB 的文件在 assemble 时被拦下
        const huge = Buffer.alloc(21 * 1024 * 1024, 0);
        const { parts, gzip, sha256 } = encode(huge);
        const id = uploadId();
        parts.forEach((data, index) => chunks.receive(index === 0 ? { uploadId: id, index, total: parts.length, data, name: 'z.bin', gzip, sha256 } : { uploadId: id, index, data }, 'alice'));
        assert.throws(() => chunks.assemble(id, 'alice'), /20MB/);
    });
});

test('supports fine-grained 12KB-60KB chunks for large images without hitting MAX_CHUNKS', () => {
    runWithTenant('default', () => {
        const original = crypto.randomBytes(4 * 1024 * 1024); // 4MB incompressible image-like payload
        const base64 = original.toString('base64');
        const sha256 = crypto.createHash('sha256').update(original).digest('hex');
        const chunkChars = 12 * 1024; // smallest adaptive tier (456 chunks > old 256 limit!)
        const parts = [];
        for (let i = 0; i < base64.length; i += chunkChars) parts.push(base64.slice(i, i + chunkChars));
        assert.ok(parts.length > 400, `expected >400 chunks at 12KB tier, got ${parts.length}`);
        const id = uploadId();
        let progress;
        parts.forEach((data, index) => {
            progress = chunks.receive(index === 0
                ? { uploadId: id, index, total: parts.length, data, name: 'photo.png', gzip: false, sha256 }
                : { uploadId: id, index, data }, 'alice');
        });
        assert.equal(progress.done, true);
        const file = chunks.assemble(id, 'alice');
        assert.equal(file.originalname, 'photo.png');
        assert.ok(original.equals(file.buffer), '4MB fine-grained chunked image restores byte-exact');
    });
});
