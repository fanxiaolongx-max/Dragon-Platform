// node_modules/.bin/electron tests/shared-comment-capsules-browser.cjs
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('../backend/node_modules/express');

const frontend = path.join(__dirname, '../frontend');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'shared-comment-capsules-')));
app.disableHardwareAcceleration();

let win, server;
const run = code => win.webContents.executeJavaScript(code);
async function until(code) {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (await run(code)) return;
        await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error('Timed out: ' + code);
}

app.whenReady().then(async () => {
    const share = { id: 'share', sessionId: 'chat', status: 'active', title: 'Fixture', members: [] };
    const body = '第一行完整评论。\n第二行完整评论。';
    const comments = [
        { id: 'u1', anchor: 'user.1', author: 'alex', name: 'Alex', body: '同意', canDelete: true },
        { id: 'u2', anchor: 'user.1', author: 'jo', name: 'Jo', body: '可以继续' },
        { id: 'u3', anchor: 'user.1', author: 'alex', name: 'Alex', body: '较长的评论在胶囊内只显示一行摘要并且限制自身宽度' },
        { id: 'u4', anchor: 'user.1', author: 'jo', name: 'Jo', body: '另一条较长的评论在横向空间到上限时需要另起一行' },
        { id: 'u5', anchor: 'user.1', author: 'alex', name: 'Alex', body: '确认过了' },
        { id: 'u6', anchor: 'user.1', author: 'jo', name: 'Jo', body: '这条较长的评论超过右侧可用的横向空间之后会自动换行' },
        { id: 'm1', anchor: 'model.1', author: 'alex', name: 'Alex', body, quote: '这一段', prefix: '看', suffix: '内容', start: 1 },
        { id: 'm2', anchor: 'model.1', author: 'jo', name: 'Jo', body: '消息评论' },
        { id: 'm3', anchor: 'model.1', author: 'alex', name: 'Alex', body: '了解了' },
        { id: 'm4', anchor: 'model.1', author: 'jo', name: 'Jo', body: '没问题' },
        { id: 'm5', anchor: 'model.1', author: 'alex', name: 'Alex', body: '确认过了' }
    ].map(comment => ({ ...comment, createdAt: Date.now() }));
    const anchors = [{ id: 'user', anchor: 'user.1' }, { id: 'model', anchor: 'model.1' }];
    const web = express();
    web.use(express.json());
    web.get('/', (_, res) => res.type('html').send(`<!doctype html>
        <html class="platform-home" data-theme="dark"><head><meta charset="utf-8">
        <link rel="stylesheet" href="/css/dragon-claw.css"><link rel="stylesheet" href="/css/home-shell.css">
        </head><body><button id="outside">Outside</button><main id="dcThread">
        <div class="dc-msg dc-msg--user" data-msg-id="user"><div class="dc-msg-main"><div class="dc-msg-body">简短提问</div>
        <div class="dc-msg-tools"><button data-dc-copy="简短提问">Copy</button></div></div></div>
        <div class="dc-msg dc-msg--ai" data-msg-id="model"><div class="dc-msg-main"><div class="dc-msg-body">看这一段内容</div>
        <div class="dc-msg-tools"><button data-dc-copy="看这一段内容">Copy</button></div></div></div>
        </main><script>localStorage.setItem('tools_user', 'alex'); window.DragonClaw = { currentSessionId: () => 'chat' };</script>
        <script src="/js/home/shared-conversations.js"></script></body></html>`));
    web.get('/api/shared-conversations/mine', (_, res) => res.json({ items: [share] }));
    web.get('/api/shared-conversations/session/chat', (_, res) => res.json({ share }));
    web.get('/api/shared-conversations/session/chat/comments', (_, res) => res.json({ anchors, comments }));
    web.post('/api/shared-conversations/session/chat/comments', (req, res) => {
        const comment = { ...req.body, id: 'created', name: 'Alex', author: 'alex', createdAt: Date.now(), canDelete: true };
        comments.push(comment);
        res.json({ comment });
    });
    web.delete('/api/shared-conversations/session/chat/comments/u1', (_, res) => {
        const index = comments.findIndex(comment => comment.id === 'u1');
        comments.splice(index, 1);
        res.json({ ok: true });
    });
    web.use('/api', (_, res) => res.json({}));
    web.use(express.static(frontend));
    server = await new Promise(resolve => { const listening = web.listen(0, '127.0.0.1', () => resolve(listening)); });
    win = new BrowserWindow({ show: false, width: 1100, height: 850 });
    await win.loadURL('http://127.0.0.1:' + server.address().port);
    await until("document.querySelectorAll('.shc-c-chip').length === 11");
    assert.equal(await run(`['user','model'].every(id => {
        const message = document.querySelector('[data-msg-id="' + id + '"]');
        const [first, second] = [...message.querySelectorAll('.shc-c-chip')].map(chip => chip.getBoundingClientRect());
        return first.top === second.top && second.left > first.left;
    })`), true, 'comments fit horizontally under short user messages and quoted answers');
    const desktopChips = await run(`[...document.querySelectorAll('.dc-msg--ai .shc-c-chip')].map(chip => ({
        top: chip.offsetTop, width: chip.offsetWidth, rowWidth: chip.parentElement.clientWidth
    }))`);
    assert.equal(desktopChips.length, 5);
    assert.ok(desktopChips.every(chip => chip.top === desktopChips[0].top), `five compact comments fit on one desktop answer row: ${JSON.stringify(desktopChips)}`);
    assert.equal(await run(`(() => {
        const row = document.querySelector('.dc-msg--user .shc-c-chips');
        const chips = [...row.children].map(chip => chip.getBoundingClientRect());
        const { width, right } = row.getBoundingClientRect();
        const message = row.closest('.dc-msg');
        const bubble = message.querySelector('.dc-msg-body').getBoundingClientRect();
        return width <= Math.min(message.clientWidth * .78, 800) + 1 && right === bubble.right &&
            chips.every(chip => chip.width <= 170) && chips.slice(0, 5).every(chip => chip.top === chips[0].top) &&
            chips[5].top > chips[0].top;
    })()`), true, 'five comments fit on the right while longer rows wrap with a left margin');
    assert.equal(await run(`(() => {
        const message = document.querySelector('.dc-msg--user');
        const list = message.querySelector('.shc-c-list');
        const bubble = message.querySelector('.dc-msg-body');
        const withComments = bubble.getBoundingClientRect();
        list.remove();
        const withoutComments = bubble.getBoundingClientRect();
        message.append(list);
        return withComments.width === withoutComments.width && withComments.x === withoutComments.x;
    })()`), true, 'comments do not resize or move the original message bubble');
    assert.equal(await run("document.querySelectorAll('mark.shc-c-hl').length"), 1);
    await run("document.querySelector('[data-shc-cmt-chip=m1]').click()");
    await until("document.querySelector('.shc-c-expanded.is-open').getBoundingClientRect().height > 50");
    assert.equal(await run("document.querySelector('.shc-c-expanded.is-open .shc-c-text').textContent"), body);
    await run("document.querySelector('.shc-c-expanded.is-open [data-shc-cmt-jump]').click()");
    assert.equal(await run("document.querySelector('mark.shc-c-hl').classList.contains('is-flash')"), true);
    await run("document.querySelector('[data-shc-cmt-chip=m2]').click()");
    assert.equal(await run("document.querySelectorAll('.shc-c-chip[aria-expanded=true]').length"), 1);
    assert.equal(await run("document.querySelector('.shc-c-expanded.is-open .shc-c-text').textContent"), '消息评论');
    await run("outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))");
    await until("[...document.querySelectorAll('.shc-c-expanded')].every(panel => panel.inert && panel.getBoundingClientRect().height === 0)");
    await run(`const chip = document.querySelector('[data-shc-cmt-chip=m1]'); chip.focus(); chip.click();
        chip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); void 0;`);
    assert.equal(await run("document.activeElement.getAttribute('aria-expanded')"), 'false');

    await run("document.querySelector('.dc-msg--ai [data-shc-cmt]').click()");
    await until("!!document.querySelector('.shc-c-compose textarea')");
    await run(`const area = document.querySelector('.shc-c-compose textarea'); area.value = '新评论'; area.form.requestSubmit(); void 0;`);
    await until("!!document.querySelector('[data-shc-cmt-chip=created]') && !document.querySelector('.shc-c-compose')");
    await run(`document.querySelector('[data-shc-cmt-chip=u1]').click(); document.querySelector('[data-shc-cmt-del=u1]').click()`);
    await until("!document.querySelector('[data-shc-cmt-chip=u1]')");

    win.setSize(390, 850);
    await until('innerWidth <= 390');
    await run("document.documentElement.dataset.theme = 'light'");
    assert.equal(await run("document.documentElement.scrollWidth <= innerWidth"), true);
    assert.equal(await run("[...document.querySelectorAll('.shc-c-chips')].every(row => row.scrollWidth <= row.clientWidth + 1)"), true);
    assert.equal(await run(`[...document.querySelectorAll('.shc-c-chips')].every(row => {
        const chips = [...row.children];
        return chips.at(-1).getBoundingClientRect().top > chips[0].getBoundingClientRect().top;
    })`), true, 'user and answer chips both wrap on narrow screens');
    console.log('PASS: horizontal message and quote capsules, expand and dismiss, quote navigation, posting, deletion and narrow layout');
    win.destroy();
    server.close();
    app.exit(0);
}).catch(error => {
    console.error(error);
    win?.destroy();
    server?.close();
    app.exit(1);
});
