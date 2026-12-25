const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = relPath => fs.readFileSync(path.join(root, relPath), 'utf8');

function loadMarkdownRenderer() {
    const source = read('frontend/js/shared/ai-assistant.js');
    const escape = source.match(/function escapeHtml\(text\) \{[\s\S]*?\n {4}\}/)[0];
    const render = source.match(/function renderMarkdownLike\(text[^\n]*\) \{[\s\S]*?\n {8}return blocks\.join\(''\);\n {4}\}/)[0];
    return new Function(`${escape}\n${render}\nreturn renderMarkdownLike;`)();
}

test('assistant markdown renders safe links only', () => {
    const render = loadMarkdownRenderer();
    const html = render('打开 [会议考勤](/tools/tool-msf5b7nn)、[官网](https://example.com)、[坏](javascript:alert(1))、[跨站](//evil.com) 与 `[x](/y)`');
    assert.match(html, /<a class="ai-md-link" href="\/tools\/tool-msf5b7nn">会议考勤<\/a>/);
    assert.match(html, /<a class="ai-md-link" href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">官网<\/a>/);
    assert.doesNotMatch(html, /href="javascript:/);
    assert.doesNotMatch(html, /href="\/\/evil\.com"/);
    assert.match(html, /<code>\[x\]\(\/y\)<\/code>/);
    assert.doesNotMatch(render('[<img src=x onerror=alert(1)>](/a)'), /<img/);
});

test('assistant markdown keeps nested and long code fences in one block', () => {
    const render = loadMarkdownRenderer();
    const blocks = html => html.match(/<pre\b/g)?.length || 0;
    // Skill 正文含 ```sql，外层又用 ``` 包住：整段仍是一个代码块，后续正文正常渲染
    const skill = render('```markdown\n## 步骤 0\n执行：\n```sql\nSELECT 1 AS test LIMIT 1\n```\n- 返回 1 行\n```\n收尾说明');
    assert.equal(blocks(skill), 1);
    assert.match(skill, /<pre data-language="markdown"><code>## 步骤 0[\s\S]*```sql\nSELECT 1 AS test LIMIT 1\n```\n- 返回 1 行<\/code><\/pre><button[^>]*class="ai-code-copy"[\s\S]*?<\/button><\/div><p>收尾说明<\/p>/);
    // 外层用更长的围栏或 ~~~：内部的 ``` 一律是内容
    const longFence = render('````md\n```\nraw\n```\n````');
    assert.equal(blocks(longFence), 1);
    assert.match(longFence, /<code>```\nraw\n```<\/code>/);
    assert.match(render('~~~\n```js\nx()\n~~~\nafter'), /<code>```js\nx\(\)<\/code><\/pre><button[\s\S]*?<\/button><\/div><p>after<\/p>/);
    // 普通代码块与流式输出中未闭合的块不受影响
    assert.match(render('```js\nconst a = 1;\n```\n后文'), /<pre data-language="js"><code>const a = 1;<\/code><\/pre>(?:<button[\s\S]*?<\/button>)?<\/div><p>后文<\/p>/);
    assert.match(render('```sql\nSELECT *\nFROM t'), /<code>SELECT \*\nFROM t<\/code><\/pre>(?:<button[\s\S]*?<\/button>)?<\/div>$/);
    // 行内代码里的反引号不当作围栏
    assert.equal(blocks(render('```js `x` ``` 不是围栏')), 0);
});

test('assistant exposes rendering and streaming helpers for the home agent', () => {
    const source = read('frontend/js/shared/ai-assistant.js');
    const exportBlock = source.slice(source.indexOf('window.ToolsAIAssistant = {'));
    ['renderMarkdown: renderMarkdownLike', 'renderGrounding', 'requestStreamingChat', 'openKnowledgeGraph'].forEach(name => {
        assert.ok(exportBlock.includes(name), `${name} is exported`);
    });
});

test('chat route switches to an all-round persona for the home agent only', () => {
    const source = read('backend/routes/ai.js');
    assert.match(source, /const homeAgent = agent === 'dragon-claw-home';/);
    assert.match(source, /scopeRule = homeAgent\s*\?\s*`8\. 不要声称自己只专注于本平台/);
    // 页面内悬浮助手保持原有的平台范围约束
    assert.match(source, /: `8\. 如果用户的提问超出系统功能范畴，礼貌说明你专注于本工具中台。`/);
    assert.match(source, /\$\{scopeRule\}\n\$\{aiSettings\.systemPrompt/);
});

test('home page hosts Dragon Claw above the tool grid and wires it to the agent mode', () => {
    const html = read('frontend/index.html');
    const agent = read('frontend/js/home/dragon-claw.js');
    assert.match(html, /<section class="dc" id="dragonClaw"/);
    assert.ok(html.indexOf('id="dragonClaw"') < html.indexOf('id="toolsGrid"'));
    ['dcThread', 'dcComposer', 'dcInput', 'dcPrompts', 'dcNewChat', 'dcBackToTools', 'homeKnowledgeGraphEntry', 'homeF12QuickDownloads']
        .forEach(id => assert.match(html, new RegExp(`id="${id}"`), `${id} exists`));
    assert.match(html, /href="\/css\/dragon-claw\.css"/);
    assert.ok(html.indexOf('src="/js/home/workspace.js"') < html.indexOf('src="/js/home/dragon-claw.js"'));
    assert.match(agent, /agent: 'dragon-claw-home'/);
    assert.match(agent, /requestStreamingChat/);
});

test('home release version comes from shared platform state instead of hidden navigation', () => {
    const runtime = read('frontend/js/shared/platform-runtime.js');
    const shell = read('frontend/js/home/home-shell.js');
    assert.match(runtime, /ToolsAppVersion\?\.get|\/api\/app-version/);
    assert.match(runtime, /publishPlatformStatus\(\{ version:/);
    assert.match(shell, /ToolsPlatform\?\.status\(\).version/);
    assert.doesNotMatch(shell, /nav-resource-version-display|watchNavbar|mirrorNavbar/);
});

test('dragon-claw styles grounding basis chips for dark theme and prevents light hover wash out', () => {
    const css = read('frontend/css/dragon-claw.css');
    assert.match(css, /\.dc-msg\s+\.ai-grounding/);
    assert.match(css, /\.dc-msg\s+button\.ai-grounding-item:hover,\s*\.dc-msg\s+\.ai-grounding-graph:hover/);
    assert.match(css, /\.dc-msg\s+button\.ai-grounding-item:hover[\s\S]*?background:\s*rgba\(100,\s*255,\s*218,/);
    assert.match(css, /\.dc-msg\s+\.ai-grounding-graph\.metric-reference/);
});


test('export-log button offers an HTML snapshot and the JSON debug log', () => {
    const html = read('frontend/index.html');
    const script = read('frontend/js/home/dragon-claw.js');
    const exporter = read('frontend/js/home/dragon-claw-export.js');
    assert.match(html, /id="dcExportLog"[^>]*aria-haspopup="menu"/);
    assert.match(html, /id="dcExportMenu"[^>]*role="menu"/);
    assert.ok(html.indexOf('/js/home/dragon-claw-export.js') < html.indexOf('/js/home/dragon-claw.js'), 'exporter loads before Dragon Claw');
    assert.match(script, /kind === 'html' \? exportChatHtml\(\) : exportChatLog\(\)|if \(kind === 'html'\) exportChatHtml\(\); else exportChatLog\(\);/);
    // 分页的更早记录按需加载到导出范围，快照才完整
    assert.match(script, /await loadExportHistory\(\);[\s\S]*?DragonClawExport\.buildHtml/);
    // 快照内联图片和文件，大文件按上限跳过；重复图片只存一份
    assert.match(exporter, /const FILE_LIMIT = /);
    assert.match(exporter, /\/api\/agent-files\/stat\?path=/);
    assert.match(exporter, /function dedupeImages/);
    // 太久远的不导出：只取最近一段时间、最多若干条
    assert.match(script, /const EXPORT_DAYS = \d+;/);
    assert.match(script, /const EXPORT_MAX_MESSAGES = \d+;/);
    assert.match(exporter, /function trimToRecent/);
});
