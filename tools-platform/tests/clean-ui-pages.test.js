// 报表看板、一键催办、旧月报共用 clean-ui：页面要接上样式，用到的每个图标都要有定义，否则按钮上会是一个实心方块。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../frontend', file), 'utf8');

test('the shared style is linked and enabled on every page that uses it', () => {
    for (const [page, css] of [['report', 'report-clean'], ['expedite', 'expedite-clean'], ['monthly', 'monthly-clean']]) {
        const html = read(`pages/${page}.html`);
        assert.ok(html.indexOf('/css/clean-ui.css') < html.indexOf(`/css/${css}.css`) && html.includes('/css/clean-ui.css'), page);
        assert.match(html, /<body class="[^"]*\bclean-ui\b/);
    }
});

test('every icon in use has a definition', () => {
    const defined = new Set([...read('css/clean-ui.css').matchAll(/data-i="(\w+)"\] \{/g)].map(match => match[1]));
    const used = new Set();
    for (const file of ['pages/report.html', 'pages/expedite.html', 'js/report/report.js', 'js/expedite-welink-send.js']) {
        const source = read(file);
        for (const match of source.matchAll(/class="ui-ico" data-i="(\w+)"/g)) used.add(match[1]);
        for (const match of source.matchAll(/\bicon = '([^']+)';/g)) used.add(match[1]);
    }
    assert.ok(used.size > 15);
    assert.deepEqual([...used].filter(name => !defined.has(name)), []);
});

test('the dashboard toolbar follows the selected language', () => {
    const html = read('pages/report.html'), i18n = read('js/report/i18n.js');
    const actions = [...html.matchAll(/class="btn-report-action[^"]*" onclick="(\w+\(\))"/g)].map(match => match[1]);
    assert.equal(actions.length, 7);
    for (const action of actions) assert.ok(i18n.includes(`.report-toolbar-actions button[onclick="${action}"] .btn-text`), action);
});
