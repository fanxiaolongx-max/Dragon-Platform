const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const viewer = fs.readFileSync(path.join(root, 'backend/builtin-tools/chat-history-center/chat-viewer.js'), 'utf8');
const graph = fs.readFileSync(path.join(root, 'frontend/js/shared/ai-knowledge-graph-spatial-themes-v5.js'), 'utf8');
const slice = (source, from, to) => {
    const start = source.indexOf(from), end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `找不到代码片段 ${from}`);
    return source.slice(start, end);
};

class Node { constructor(tag, text = '') { this.tag = tag; this.text = text; this.children = []; }
    append(...items) { this.children.push(...items); }
    set textContent(value) { this.children = [new Node('#text', value)]; }
    get textContent() { return this.tag === '#text' ? this.text : this.children.map(item => item.textContent).join(''); } }

function linkify(text, keyword = '', plain) {
    const context = vm.createContext({ document: { createElement: tag => new Node(tag), createTextNode: value => new Node('#text', value) } });
    vm.runInContext(slice(viewer, '    const URL_PATTERN', '    async function') + '\nthis.run = appendLinkified;', context);
    const host = new Node('div');
    context.run(host, text, keyword, plain);
    return host;
}
const links = host => host.children.filter(item => item.tag === 'a');

test('chat messages turn http(s) and www addresses into safe new-page links', () => {
    const host = linkify('看这个https://youtube.com/playlist?list=PL_1&si=9y，还有 www.example.com/a。');
    assert.deepEqual(links(host).map(item => item.href), ['https://youtube.com/playlist?list=PL_1&si=9y', 'https://www.example.com/a']);
    assert.ok(links(host).every(item => item.target === '_blank' && item.rel === 'noopener noreferrer'));
    assert.equal(host.textContent, '看这个https://youtube.com/playlist?list=PL_1&si=9y，还有 www.example.com/a。');
});

test('trailing punctuation stays outside the link and balanced brackets stay inside', () => {
    assert.equal(links(linkify('(https://a.com/x).'))[0].href, 'https://a.com/x');
    assert.equal(links(linkify('https://en.wikipedia.org/wiki/Foo_(bar)'))[0].href, 'https://en.wikipedia.org/wiki/Foo_(bar)');
    for (const text of ['javascript:alert(1)', 'www.', 'http://', '普通文字 a.b']) assert.equal(links(linkify(text)).length, 0, text);
});

test('search highlighting works inside links and emoji conversion never touches the address', () => {
    const host = linkify('去 https://a.com/News 看 news', 'news');
    assert.equal(links(host)[0].children.filter(item => item.tag === 'mark').length, 1);
    assert.equal(host.children.filter(item => item.tag === 'mark').length, 1);
    const plain = linkify('[强] https://a.com/[强]', '', text => text.replaceAll('[强]', '👍'));
    assert.ok(plain.textContent.startsWith('👍 https://a.com/['));
});

test('graph chat records escape content around clickable addresses', () => {
    const context = vm.createContext({ escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') });
    vm.runInContext(slice(graph, '    function linkifyHtml', '    function chatRecordEndpoint') + '\nthis.run = linkifyHtml;', context);
    assert.equal(context.run('<b>x</b> https://a.com/?a=1&b="><img>'),
        '&lt;b&gt;x&lt;/b&gt; <a href="https://a.com/?a=1&amp;b=" target="_blank" rel="noopener noreferrer">https://a.com/?a=1&amp;b=</a>&quot;&gt;&lt;img&gt;');
});

function graphSource(stored, enabled) {
    const storage = { chat_history_dataset: stored };
    const context = vm.createContext({
        localStorage: { getItem: key => storage[key] ?? null, setItem: (key, value) => { storage[key] = value; } },
        overlay: { querySelector: () => ({ setAttribute() {}, querySelectorAll: () => [] }) },
        isChatMode: () => true, kgT: key => key, authHeaders: () => ({}), closeChatRecordDialog() {}, loadGraph: async () => { context.loads += 1; }, loads: 0,
        fetch: async () => ({ ok: true, json: async () => ({ enabled }) })
    });
    vm.runInContext(slice(graph, '    let chatWechatEnabled', '    // 聊天内容里的网址') + '\nObject.assign(this, { chatApi, refreshChatSource, switchChatSource });', context);
    return { context, storage };
}

test('graph source switch reloads with the private dataset and only when it changes', async () => {
    const { context, storage } = graphSource('team', true);
    assert.equal(context.chatApi('/x'), '/x');
    await context.switchChatSource('wechat');
    await context.switchChatSource('wechat');
    assert.equal(context.loads, 1);
    assert.equal(storage.chat_history_dataset, 'wechat');
    assert.equal(context.chatApi('/x?a=1'), '/x?a=1&dataset=wechat');
});

test('accounts without the private dataset fall back to team data', async () => {
    const { context, storage } = graphSource('wechat', false);
    await context.refreshChatSource();
    assert.equal(storage.chat_history_dataset, 'team');
});
