const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'speaker-segments-'));
process.env.TOOLS_DATA_DIR = temp;
const { toTurns, toCuts, whoSpoke, available } = require('../backend/models/speaker-segments');
test.after(async () => {
    await require('../backend/models/control-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true });
});
const seg = (start, end, speaker) => ({ start, end, speaker });

test('pieces of one person are joined, others are not', () => {
    assert.deepEqual(toTurns([seg(5, 6, 1), seg(0, 2, 0), seg(3, 4, 0), seg(9, 10, 1)], ['a', 'b']), [
        { start: 0, end: 4, name: 'a' }, { start: 5, end: 6, name: 'b' }, { start: 9, end: 10, name: 'b' }]);
    assert.equal(toTurns([seg(0, 2, 0), seg(3, 4, 1)], ['a', 'a']).length, 1, 'two voices with the same name');
    const choppy = Array.from({ length: 200 }, (_, i) => seg(i, i + (i % 2 ? 0.5 : 0.9), i % 2));
    assert.equal(toTurns(choppy, ['a', 'b'], 400).length, 200);
    assert.ok(toTurns(choppy, ['a', 'b'], 50).length <= 50, 'too choppy: short ones join the previous turn');
});

test('cuts cover the whole recording once, without reaching into the next turn', () => {
    const check = (turns, total) => {
        const cuts = toCuts(turns, total);
        assert.equal(cuts[0].start, 0);
        assert.equal(cuts.at(-1).end, total);
        cuts.forEach((cut, i) => { assert.ok(cut.end > cut.start); if (i) assert.equal(cut.start, cuts[i - 1].end); });
        return cuts;
    };
    assert.deepEqual(check([{ start: 1, end: 4, name: 'a' }, { start: 5, end: 8, name: 'b' }], 9), [{ start: 0, end: 4.5, name: 'a' }, { start: 4.5, end: 9, name: 'b' }]);
    assert.deepEqual(check([{ start: 10, end: 12, name: 'a' }], 30).map(cut => [cut.start, cut.end, cut.name]), [[0, 9, ''], [9, 13, 'a'], [13, 30, '']], 'long gaps are kept, without a name');
    check([{ start: 0, end: 5, name: 'a' }, { start: 3, end: 4, name: 'b' }, { start: 4.5, end: 9, name: 'a' }], 9);
});

test('known people by name, others numbered in the order they speak', async () => {
    const deps = names => ({ usable: () => true, analyze: async () => ({ segments: [seg(0, 3, 2), seg(4, 6, 0), seg(7, 9, 1)], speakers: [{ vectors: [] }, { vectors: [] }, { vectors: [] }] }), match: async () => names });
    const found = await whoSpoke({ total: 10 }, deps(['', '小王', '']));
    assert.deepEqual([found.cuts.map(cut => cut.name), found.known, found.unknown], [['说话人 1', '说话人 2', '小王'], ['小王'], 2]);
    const alone = await whoSpoke({ total: 10 }, { ...deps(['']), analyze: async () => ({ segments: [seg(0, 3, 0)], speakers: [{ vectors: [] }] }) });
    assert.equal(alone.cuts[0].name, '说话人 1', 'a single stranger can be given a name later');
    assert.equal(await whoSpoke({ total: 10 }, { ...deps([]), analyze: async () => ({ segments: [], speakers: [] }) }), null);
    assert.equal(available(), false);
    assert.equal(await whoSpoke({ total: 10 }), null, 'works without the optional models');
});
