// Run with node_modules/.bin/electron tests/chat-notify-browser.cjs
// 网页系统通知：账号菜单开关、较长回复时的询问、离开才弹、点通知回到对话、多标签页只留一个连接。
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const frontend = path.join(__dirname, '../frontend');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'chat-notify-')));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
    const streams = new Set();
    let nextId = 10;
    const web = express();
    const page = fs.readFileSync(path.join(frontend, 'index.html'), 'utf8')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
        .replace('</body>', `<script>
            localStorage.setItem('tools_token','t');localStorage.setItem('tools_user','alice');localStorage.setItem('tools_role','admin');
            window.popups=[];window.opened=[];window.away=false;
            window.Notification=class{static permission=localStorage.getItem('perm')||'default';static async requestPermission(){localStorage.setItem('perm','granted');return this.permission='granted'}
                constructor(title,options){this.title=title;Object.assign(this,options);window.popups.push(this)}close(){this.closed=true}};
            document.hasFocus=()=>!window.away;
            window.DragonClaw={openChat:id=>window.opened.push(id)};
        </script><script src="/js/shared/toast.js"></script><script src="/js/home/chat-notify.js"></script></body>`);
    web.get('/', (_, res) => res.type('html').send(page));
    web.get('/api/ai/notices', (req, res) => {
        res.type('application/x-ndjson').flushHeaders();
        res.write('{"boot":"b1","id":10}\n');
        streams.add(res);
        res.on('close', () => streams.delete(res));
    });
    web.get('/api/*', (_, res) => res.json({}));
    web.use(express.static(frontend));
    const server = await new Promise(resolve => { const listener = web.listen(0, '127.0.0.1', () => resolve(listener)); });
    const url = `http://127.0.0.1:${server.address().port}`;
    const push = event => streams.forEach(res => res.write(`${JSON.stringify({ id: ++nextId, runId: `r${nextId}`, title: '', text: '', ...event })}\n`));
    const open = async () => { const win = new BrowserWindow({ show: false, width: 1100, height: 760 }); await win.loadURL(url); return win; };
    const run = (win, code) => win.webContents.executeJavaScript(`(async()=>{${code}})()`, true);
    const until = async (check, label) => { for (let i = 0; i < 60; i++) { if (await check()) return; await wait(50); } assert.fail(label); };
    let code = 0;
    try {
        const first = await open();
        assert.equal(streams.size, 0, 'nothing connects before it is turned on');
        // 较长的回复才问；答完就收起
        await run(first, `const real=window.setTimeout;window.setTimeout=(fn,ms,...rest)=>real(fn,ms===15000?20:ms,...rest);ChatNotify.replyStarted();`);
        await until(() => run(first, `return Boolean(document.getElementById('dcNotifyAsk'))`), 'asks during a long reply');
        const ask = await run(first, `const bar=document.getElementById('dcNotifyAsk');const box=bar.getBoundingClientRect();return {next:bar.nextElementSibling.id,wide:box.width>0&&box.right<=innerWidth}`);
        assert.equal(ask.next, 'dcComposer');
        await run(first, `ChatNotify.replyEnded()`);
        assert.equal(await run(first, `return Boolean(document.getElementById('dcNotifyAsk'))`), false);
        await run(first, `ChatNotify.replyStarted()`);
        await until(() => run(first, `return Boolean(document.getElementById('dcNotifyAsk'))`), 'asks again while unanswered');
        await run(first, `document.querySelector('#dcNotifyAsk [data-on]').click()`);
        await until(() => streams.size === 1, 'connects after permission is granted');
        assert.equal(await run(first, `return ChatNotify.enabled()`), true);

        // 正在看页面：不弹；离开：弹，点了回到对话
        push({ kind: 'done', sessionId: 's1', title: '本周工单' });
        await wait(150);
        assert.equal(await run(first, `return popups.length`), 0);
        await run(first, `away=true;window.dispatchEvent(new Event('blur'))`);
        push({ kind: 'done', sessionId: 's1', title: '本周工单' });
        push({ kind: 'approval', sessionId: 's2', title: '发版', text: '执行命令：npm test' });
        await until(() => run(first, `return popups.length===2`), 'notifies while away');
        const shown = await run(first, `popups[0].onclick();return popups.map(p=>({title:p.title,body:p.body,sticky:p.requireInteraction,closed:Boolean(p.closed)})).concat(opened)`);
        assert.deepEqual(shown, [
            { title: '回复完成 · Dragon Claw', body: '本周工单', sticky: false, closed: true },
            { title: '等你审批 · Dragon Claw', body: '发版\n执行命令：npm test', sticky: true, closed: false }, 's1'
        ]);

        // 第二个标签页：不另开连接；它在前台时第一个标签页也不弹；第一个关掉后由它接手
        const second = await open();
        await wait(200);
        assert.equal(streams.size, 1, 'tabs share one connection');
        push({ kind: 'done', sessionId: 's3' });
        await wait(200);
        assert.equal(await run(first, `return popups.length`), 2, 'another tab is being looked at');
        first.destroy();
        await until(() => streams.size === 1, 'the remaining tab takes over');
        await until(() => run(second, `return ChatNotify.enabled()`), 'preference is shared');
        await run(second, `away=true;window.dispatchEvent(new Event('blur'))`);
        await wait(100);
        push({ kind: 'error', sessionId: 's4', title: '导出', text: '模型暂时不可用' });
        await until(() => run(second, `return popups.length===1`), 'the second tab notifies');
        assert.equal(await run(second, `return popups[0].title`), '回复出错 · Dragon Claw');

        await run(second, `await ChatNotify.setEnabled(false)`);
        await until(() => streams.size === 0, 'turning it off closes the connection');
        // 授权等待期间立即展示引导且避免重复请求，取消授权时区分提示且不永久写入 off
        const pendingFlow = await run(second, `
            let reqCount = 0, finishReq;
            Notification.permission = 'default';
            Notification.requestPermission = () => { reqCount++; return new Promise(r => { finishReq = r; }); };
            localStorage.removeItem('dc_notify');
            const p1 = ChatNotify.setEnabled(true);
            const duringPending = { pending: ChatNotify.pending(), reqCount, toast: document.body.innerText.includes('地址栏') };
            const p2 = ChatNotify.setEnabled(true);
            const afterDup = { reqCount };
            finishReq('default');
            const res = await Promise.all([p1, p2]);
            return { duringPending, afterDup, res, stillPending: ChatNotify.pending(), asked: localStorage.getItem('dc_notify'), dismissedToast: document.body.innerText.includes('未完成通知授权') };
        `);
        assert.deepEqual(pendingFlow, {
            duringPending: { pending: true, reqCount: 1, toast: true },
            afterDup: { reqCount: 1 },
            res: [false, false],
            stillPending: false,
            asked: null,
            dismissedToast: true
        });
        // 浏览器拒绝时说明怎么办，不会一直再问
        const blocked = await run(second, `Notification.permission='denied';const on=await ChatNotify.setEnabled(true);return {on,asked:localStorage.getItem('dc_notify'),toast:document.body.innerText.includes('通知”改为允许')}`);
        assert.deepEqual(blocked, { on: false, asked: 'off', toast: true });
        console.log('chat-notify browser test passed');
    } catch (error) { console.error(error); code = 1; }
    server.closeAllConnections(); server.close();
    app.exit(code);
});
