const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-examples-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'report');

const DEFAULTS = path.join(__dirname, '../backend/defaults');
const boardsPath = require.resolve('../backend/models/ai-bi-repository');
const reports = require('../backend/models/ai-report-repository');

test.after(async () => {
    await require('../backend/models/app-db').closeDatabase();
    await require('../backend/models/tenant-sqlite-pool').closeAll().catch(() => {});
    fs.rmSync(sandbox, { recursive: true, force: true });
});

const exampleFiles = () => [
    path.join(DEFAULTS, 'ai-report-example.json'),
    ...['ai-bi-examples', 'ai-report-examples'].flatMap(dir => fs.readdirSync(path.join(DEFAULTS, dir)).filter(name => name.endsWith('.json')).map(name => path.join(DEFAULTS, dir, name)))
];

test('every team gets the built-in AI BI boards once, with data, prompts and the conversation behind each cell', async () => {
    const boards = require(boardsPath);
    const examples = boards.exampleBoards();
    assert.ok(examples.length >= 4, 'four built-in boards');
    const listed = await boards.list();
    for (const example of examples) assert.ok(listed.some(item => item.id === example.id), `${example.name} installed`);
    assert.equal(listed[0].id, 'example-bi-ops-quality-bigscreen', 'the big screen opens first');

    for (const example of examples) {
        const board = await boards.read(example.id);
        assert.ok(board.items.length >= 8);
        for (const item of board.items) {
            assert.ok(item.output?.html || item.output?.widgets?.length, `${board.name} / ${item.title} has data`);
            assert.ok(item.recipe?.compute || item.recipe?.view || item.recipe?.query, `${item.title} keeps its recipe`);
            assert.ok(item.prompt && item.prompt === item.recipePrompt, `${item.title} prompt is in sync`);
            assert.equal(item.chat[0].role, 'user', `${item.title} starts with what the user asked`);
            assert.deepEqual(item.chat.at(-1), { role: 'ai', kind: 'prompt', text: item.prompt }, `${item.title} ends with its cell prompt`);
        }
    }

    // 删掉的示例不会因为重启再装回来；改过的示例也不会被覆盖
    await boards.remove('example-bi-risk-governance');
    const edited = await boards.read('example-bi-delivery-ops');
    await boards.save({ ...edited, name: '我的运营看板' }, 'tester');
    delete require.cache[boardsPath];
    const reloaded = require(boardsPath);
    const again = await reloaded.list();
    assert.equal(again.some(item => item.id === 'example-bi-risk-governance'), false);
    assert.equal(again.find(item => item.id === 'example-bi-delivery-ops').name, '我的运营看板');
});

test('the built-in monthly reports include the two new examples alongside the original one', async () => {
    const ids = reports.exampleReports().map(item => item.id);
    assert.deepEqual(ids.slice(0, 1), ['network-security-monthly-example']);
    for (const id of ['platform-operations-monthly-example', 'risk-sla-monthly-example']) {
        assert.ok(ids.includes(id), `${id} bundled`);
        const doc = await reports.read(id);
        const cells = doc.chapters.flatMap(chapter => chapter.cells);
        assert.ok(cells.length >= 10);
        for (const cell of cells) {
            assert.ok(cell.output?.html, `${doc.name} cell ${cell.id} has rendered data`);
            assert.ok(cell.chat.some(message => message.role === 'user'), `${cell.id} keeps what the user asked`);
            assert.equal(cell.chat.at(-1).kind, 'prompt');
        }
    }
    const listed = await reports.list();
    assert.equal(listed.filter(item => item.isDefault).length, 1, 'only one default report');
});

test('built-in templates carry no customer names, regions, contact details or keys', () => {
    const leak = /sk-[A-Za-z0-9]{12,}|Egypt|埃及|Vodafone|Orange|Etisalat|Telecom|(?<![A-Za-z0-9_])(?:VDF|TE|ORG|ET)(?![A-Za-z0-9_])|[\w.+-]+@[\w-]+\.(?:com|cn|net)\b|(?<![\w])[a-z]\d{8}(?![\w])/;
    for (const file of exampleFiles()) {
        const text = fs.readFileSync(file, 'utf8');
        const match = text.match(leak);
        assert.equal(match, null, `${path.basename(file)} contains “${match?.[0]}” near: ${match ? text.slice(Math.max(0, match.index - 60), match.index + 40) : ''}`);
    }
});
