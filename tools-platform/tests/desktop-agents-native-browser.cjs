// Exercise the actual CDP adapter against an isolated Electron desktop fixture.
// No real desktop client, conversation or model is used by this test.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict'), express = require('express');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-native-ui-'));
app.setPath('userData', temp);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('remote-debugging-port', '0');
process.env.TOOLS_DESKTOP_AGENT_HOME = temp;
const id = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222', fresh='33333333-3333-4333-8333-333333333333';
let win, server;
setTimeout(() => { console.error('Native desktop fixture timed out'); app.exit(1); }, 45000).unref();
app.whenReady().then(async () => {
    const web = express();
    web.get(['/c/:id','/'], (_req, res) => res.type('html').send(`<!doctype html><body>
      <div data-testid="conversation-row-sidebar" data-cascade-id="${id}"><a href="/c/${id}" aria-label="Original desktop title"></a><span>Original desktop title</span><small>4h</small></div>
      <div data-testid="conversation-row-sidebar" data-cascade-id="${other}"><a href="/c/${other}" aria-label="Other running conversation"></a><button aria-label="Stop execution"></button></div>
      <a data-testid="new-conversation-button" href="/">New Conversation</a><button id="modelPicker" aria-label="Select model, current: Gemini Fixture Medium">Gemini Fixture</button><div id="modelOptions"></div><div id="timeline"></div><div data-testid="agent-input-box"><div role="combobox" contenteditable="true" style="white-space:pre-wrap"></div><button data-testid="send-button">Send</button></div>
      <script>window.submissions=0;window.readinessMode='normal';window.keyboardSeen=false;
      document.getElementById('modelPicker').onclick=()=>{document.getElementById('modelOptions').innerHTML=['Gemini Fixture Medium New','Claude Fixture High'].map(m=>'<button role=menuitem>'+m+'</button>').join('');document.querySelectorAll('[role=menuitem]').forEach(b=>b.onclick=()=>{if(!window.rejectModel)document.getElementById('modelPicker').setAttribute('aria-label','Select model, current: '+b.textContent.replace(/ New$/,''));document.getElementById('modelOptions').replaceChildren();});};document.addEventListener('keydown',e=>{if(e.key==='Escape')document.getElementById('modelOptions').replaceChildren();});
      const editor=document.querySelector('[contenteditable]'),sendButton=document.querySelector('[data-testid=send-button]');
      editor.addEventListener('keydown',e=>{if(e.isTrusted&&e.key===' ')window.keyboardSeen=true;});
      editor.addEventListener('input',()=>{if(window.mountSendOnInput&&!sendButton.isConnected)setTimeout(()=>editor.parentElement.append(sendButton),120);if(window.readinessMode==='normal')return;sendButton.disabled=true;setTimeout(()=>{sendButton.disabled=window.readinessMode==='stalled'||!window.keyboardSeen||!editor.innerText.trim();},180);});
      document.querySelector('[data-testid=new-conversation-button]').onclick=e=>{e.preventDefault();history.pushState(null,'','/');document.getElementById('timeline').replaceChildren();};window.deliver=true;document.querySelector('[data-testid=send-button]').onclick=()=>{const input=document.querySelector('[contenteditable]');if(!window.deliver)return;window.submissions++;if(location.pathname==='/'){history.pushState(null,'','/c/${fresh}');const row=document.createElement('div');row.dataset.cascadeId='${fresh}';row.dataset.testid='conversation-row-sidebar';row.innerHTML='<a href="/c/${fresh}" aria-label="Fresh group"></a>';document.body.prepend(row);}const bubble=document.createElement('div');bubble.dataset.testid='user-message-bubble';const text=document.createElement('div');text.dataset.quotable='true';text.style.whiteSpace='pre-wrap';text.textContent=input.innerText;bubble.append(text);const stamp=document.createElement('span');stamp.textContent='16:24';bubble.append(stamp);document.getElementById('timeline').append(bubble);input.innerText='';};</script>`));
    server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    await win.loadURL('http://127.0.0.1:' + server.address().port + '/c/' + id);
    const active = path.join(temp, 'Library/Application Support/Antigravity');
    fs.mkdirSync(active, { recursive: true });
    for (let i = 0; i < 100 && !fs.existsSync(path.join(temp, 'DevToolsActivePort')); i++)
        await new Promise(r => setTimeout(r, 30));
    fs.copyFileSync(path.join(temp, 'DevToolsActivePort'), path.join(active, 'DevToolsActivePort'));
    const native = require('../backend/models/desktop-agents/antigravity-cdp');
    const rows = await native.list(10);
    assert.equal(rows[0].title, 'Original desktop title', 'timestamps are not part of titles');
    assert.ok(Date.now()-Date.parse(rows[0].updatedAt)>=4*3600000-1000,'visible relative times remain usable without a local database');
    await win.webContents.executeJavaScript(`document.body.insertAdjacentHTML('afterbegin','<div data-testid="conversation-row-sidebar" data-cascade-id="44444444-4444-4444-8444-444444444444"><a aria-label="Old pinned chat without a timestamp"></a></div>')`);
    assert.equal((await native.list(10))[0].updatedAt,null,'first or pinned rows must not acquire a fabricated current timestamp');
    await win.webContents.executeJavaScript(`document.querySelector('[data-cascade-id="44444444-4444-4444-8444-444444444444"]').remove()`);
    assert.deepEqual(await native.send(id, 'A native follow-up'), { accepted: true }, 'another running conversation does not block this one');
    assert.deepEqual(await native.send(id, 'A native follow-up'), { accepted: true }, 'receipt requires a newly added user bubble');
    const messages = await native.messages(id);
    assert.deepEqual(messages.items.map(m => m.content), ['A native follow-up', 'A native follow-up'], 'timestamps and controls are excluded');
    // Current Antigravity shows voice controls while empty; the send button
    // only mounts after typing. Exercise the real adapter against that lifecycle.
    await win.webContents.executeJavaScript("window.mountSendOnInput=true;window.readinessMode='keyboard';window.keyboardSeen=false;document.querySelector('[data-testid=send-button]').remove()");
    const beforeDynamic=await win.webContents.executeJavaScript('window.submissions');
    await native.send(id,'Send from an empty voice composer');
    assert.equal(await win.webContents.executeJavaScript('window.submissions'),beforeDynamic+1,'a lazily mounted send button permits exactly one delivery');
    await win.webContents.executeJavaScript("window.mountSendOnInput=false;window.readinessMode='normal';document.querySelector('[contenteditable]').removeAttribute('role')");
    await assert.rejects(native.send(id,'Missing composer'),e=>e.code==='DESKTOP_INPUT_NOT_READY','missing input is not reported as an unsent draft');
    await win.webContents.executeJavaScript("document.querySelector('[contenteditable]').setAttribute('role','combobox')");
    await win.webContents.executeJavaScript(`document.querySelector('[data-cascade-id="${id}"]').insertAdjacentHTML('beforeend','<button aria-label="Stop execution"></button>')`);
    await assert.rejects(native.send(id, 'Do not send'), e => e.code === 'DESKTOP_BUSY');
    await win.webContents.executeJavaScript(`document.querySelector('[data-cascade-id="${id}"] button').remove();document.querySelector('[contenteditable]').innerText='Unsent native draft'`);
    await assert.rejects(native.send(id, 'Do not replace'), e => e.code === 'DESKTOP_DRAFT');
    await assert.rejects(native.messages(other), e => e.code === 'DESKTOP_DRAFT');
    await assert.rejects(native.createAndSend('do not overwrite'),e=>e.code==='DESKTOP_DRAFT');
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('[contenteditable]').innerText"), 'Unsent native draft');
    await win.webContents.executeJavaScript("document.querySelector('[contenteditable]').innerText='';window.deliver=false");
    await assert.rejects(native.send(id, 'Unconfirmed delivery'), e => e.code === 'DELIVERY_UNKNOWN');
    assert.equal((await native.messages(id)).items.length, 3, 'uncertain delivery is not automatically retried');
    await win.webContents.executeJavaScript("document.querySelector('[contenteditable]').innerText='';window.deliver=true");
    await win.webContents.executeJavaScript("window.readinessMode='stalled';window.keyboardSeen=false");
    const submittedBefore=await win.webContents.executeJavaScript('window.submissions');
    await assert.rejects(native.send(id,'Prepared retry'),e=>e.code==='DESKTOP_INPUT_NOT_READY');
    assert.equal(await win.webContents.executeJavaScript('window.submissions'),submittedBefore,'disabled buttons are never clicked');
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('[contenteditable]').innerText"),'Prepared retry','failed readiness preserves the draft');
    await win.webContents.executeJavaScript("window.readinessMode='keyboard';window.keyboardSeen=false");
    await native.send(id,'Prepared retry');
    assert.equal(await win.webContents.executeJavaScript('window.submissions'),submittedBefore+1,'retry resumes the exact prepared draft and clicks once');
    assert.equal((await native.messages(id)).items.filter(m=>m.content==='Prepared retry').length,1);
    await win.webContents.executeJavaScript("window.readinessMode='keyboard';window.keyboardSeen=false");
    const created=await native.createAndSend('A fresh group question');assert.deepEqual(created,{id:fresh,status:'accepted'});assert.equal((await native.messages(fresh)).items[0].content,'A fresh group question');
    const multiline='[DragonTAC:fixture]\n\nParagraph one\n\nQuestion\n\n';
    await win.webContents.executeJavaScript(`window.readinessMode='keyboard';window.keyboardSeen=false;document.querySelector('[contenteditable]').innerHTML='<p><span></span></p>';document.querySelector('[contenteditable] span').textContent=${JSON.stringify(multiline)};document.querySelector('[data-testid=send-button]').disabled=true`);
    const beforeMultiline=await win.webContents.executeJavaScript('window.submissions');
    await native.send(fresh,multiline);
    assert.equal(await win.webContents.executeJavaScript('window.submissions'),beforeMultiline+1,'trailing paragraph breaks do not make the keyboard synchronization look like edited content');
    assert.equal((await native.messages(fresh)).items.filter(m=>m.content===multiline.trim()).length,1);
    // Mermaid is an SVG-backed IMG in the native DOM, including image-only answers.
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="240" height="100"><rect width="240" height="100" fill="white"/><text x="10" y="40">Context window</text></svg>';
    const src='data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64');
    await win.webContents.executeJavaScript(`document.getElementById('timeline').insertAdjacentHTML('beforeend',
        '<div data-quotable="true"><div data-testid="planner-response-text"><p>Diagram answer</p><pre><div class="mermaid-wrapper"><img alt="Mermaid diagram" src="${src}"></div></pre></div></div>'+
        '<div data-quotable="true"><div data-testid="planner-response-text"><img alt="Mermaid diagram" src="${src}"></div></div>'+
        '<div data-testid="user-message-bubble"><img src="${src}"></div>');void 0`);
    await win.webContents.executeJavaScript(`Promise.all([...document.querySelectorAll('#timeline img')].map(i=>i.decode()))`);
    const diagrams=await native.messages(fresh);
    assert.deepEqual(diagrams.items.slice(-3).map(i=>i.role),['assistant','assistant','user']);
    assert.equal(diagrams.items.at(-3).content,'Diagram answer');
    const preview=diagrams.items.at(-3).attachments[0].path;
    assert.equal(diagrams.items.at(-2).attachments[0].path,preview,'same pixels reuse a PNG');
    assert.equal(diagrams.items.at(-1).attachments[0].path,preview,'user image keeps its own message role');
    assert.equal(fs.readFileSync(preview).subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(JSON.stringify(diagrams).includes('data:image'),false,'inline sources never go to the frontend');
    assert.equal((await native.messages(fresh)).items.at(-3).attachments[0].path,preview,'polls retain stable attachment paths');
    assert.deepEqual(await native.models(),[{id:'Gemini Fixture',name:'Gemini Fixture'},{id:'Claude Fixture',name:'Claude Fixture'}]);
    const beforeModel=await win.webContents.executeJavaScript('window.submissions');
    await native.send(fresh,'Use selected native model','Claude Fixture');
    assert.equal(await win.webContents.executeJavaScript('window.submissions'),beforeModel+1);
    assert.match(await win.webContents.executeJavaScript('document.getElementById("modelPicker").getAttribute("aria-label")'),/Claude Fixture High/);
    await assert.rejects(native.send(fresh,'No missing-model fallback','Unavailable model'),e=>e.code==='DESKTOP_MODEL_UNAVAILABLE');
    await win.webContents.executeJavaScript('window.rejectModel=true');
    await assert.rejects(native.send(fresh,'No rejected-model fallback','Gemini Fixture'),e=>e.code==='DESKTOP_MODEL_UNCONFIRMED');
    assert.equal(await win.webContents.executeJavaScript('window.submissions'),beforeModel+1);
    await win.webContents.executeJavaScript('window.rejectModel=false');
    const ssh = new BrowserWindow({ show: false });
    await ssh.loadURL('http://127.0.0.1:' + server.address().port + '/');
    await ssh.webContents.executeJavaScript(`document.body.insertAdjacentHTML('afterbegin','<button data-testid="ssh-machine-switcher">SSH: remote</button>')`);
    const hidden = '55555555-5555-4555-8555-555555555555';
    await win.webContents.executeJavaScript("document.querySelector('[contenteditable]').innerText='Keep this draft'");
    await assert.rejects(native.send(hidden, 'Hidden history follow-up'), { code: 'DESKTOP_DRAFT' });
    assert.equal(new URL(win.webContents.getURL()).pathname, '/c/' + fresh);
    await win.webContents.executeJavaScript("document.querySelector('[contenteditable]').innerText=''");
    assert.deepEqual(await native.send(hidden, 'Hidden history follow-up'), { accepted: true });
    assert.equal(new URL(win.webContents.getURL()).pathname, '/c/' + hidden);
    assert.equal(await win.webContents.executeJavaScript('window.submissions'), 1);
    assert.equal(new URL(ssh.webContents.getURL()).pathname, '/');
    assert.equal(await ssh.webContents.executeJavaScript('window.submissions'), 0);
    ssh.destroy();
    // 中文界面：按钮名是中文，也要认得出“正在运行”和模型按钮
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid="agent-input-box"]').insertAdjacentHTML('beforeend','<button class="agy-stop-button" aria-label="停止"></button>');void 0`);
    await assert.rejects(native.send(hidden, 'Busy in Chinese'), { code: 'DESKTOP_BUSY' });
    await win.webContents.executeJavaScript(`document.querySelector('.agy-stop-button').remove();const picker=document.getElementById('modelPicker');picker.dataset.testid='model-selector-trigger';picker.setAttribute('aria-label','选择模型，当前：Gemini Fixture 极高');void 0`);
    assert.deepEqual((await native.models()).map(m => m.id), ['Gemini Fixture', 'Claude Fixture']);
    // 用户同意后：先收起桌面草稿，发完放回原来的会话；放不回去也不丢
    const page = code => win.webContents.executeJavaScript(code), draftNow = () => page("document.querySelector('[contenteditable]').innerText.trim()");
    await page("window.readinessMode='normal';window.deliver=true;document.querySelector('[contenteditable]').innerHTML='<p><span>第一行草稿</span></p><p><span>第二行</span></p>';void 0");
    await assert.rejects(native.send(hidden, 'Mine first'), e => e.code === 'DESKTOP_DRAFT' && e.draft.text === '第一行草稿\n第二行' && e.draft.movable === true && e.draft.sessionId === hidden);
    let sentCount = await page('window.submissions');
    assert.deepEqual(await native.send(hidden, 'Mine first', '', { draftAction: 'aside' }), { accepted: true });
    assert.equal(await page('window.submissions'), sentCount + 1, 'only the web message is sent');
    assert.match(await draftNow(), /^第一行草稿\s+第二行$/, 'the draft is back');
    await native.send(id, 'Mine to another chat', '', { draftAction: 'aside' });
    assert.equal(new URL(win.webContents.getURL()).pathname, '/c/' + hidden, 'returns to the chat the draft belongs to');
    assert.match(await draftNow(), /^第一行草稿\s+第二行$/);
    await page("window.readinessMode='stalled';void 0");
    await assert.rejects(native.send(hidden, 'Never sent', '', { draftAction: 'aside' }), e => e.code === 'DESKTOP_INPUT_NOT_READY' && !e.draftLost);
    assert.match(await draftNow(), /^第一行草稿\s+第二行$/, 'a failed send also restores the draft');
    await page("window.readinessMode='normal';window.deliver=false;void 0");
    sentCount = await page('window.submissions');
    await assert.rejects(native.send(hidden, 'Unknown delivery', '', { draftAction: 'aside' }), e => e.code === 'DELIVERY_UNKNOWN');
    await page("window.deliver=true;document.querySelector('[contenteditable]').innerHTML='<p><span>看</span><a href=\"#\">@文件</a></p>';void 0");
    sentCount = await page('window.submissions');
    await assert.rejects(native.send(hidden, 'Not movable', '', { draftAction: 'aside' }), e => e.code === 'DESKTOP_DRAFT' && e.draft.movable === false);
    assert.equal(await draftNow(), '看@文件', 'mentions are never touched');
    assert.equal(await page('window.submissions'), sentCount);
    // 模型按钮里的小图标不算草稿里的图片；清空、先发草稿
    await page(`document.querySelector('[data-testid="agent-input-box"]').insertAdjacentHTML('beforeend','<button data-testid="model-selector-trigger"><img data-testid="model-selector-icon"></button>');document.querySelector('[contenteditable]').innerHTML='<p><span>不要了</span></p>';void 0`);
    await native.send(hidden, 'After clearing', '', { draftAction: 'clear' });
    assert.equal(await draftNow(), '', 'cleared as asked');
    assert.equal((await native.messages(hidden)).items.some(m => m.content === '不要了'), false);
    await page("document.querySelector('[contenteditable]').innerHTML='<p><span>桌面先写的</span></p>';void 0");
    assert.deepEqual(await native.send(hidden, 'Mine waits', '', { draftAction: 'send' }), { queue: true }, 'same chat: mine is queued behind it');
    assert.deepEqual((await native.messages(hidden)).items.slice(-1).map(m => m.content), ['桌面先写的']);
    await page(`document.querySelector('[data-cascade-id="${id}"] a').click();void 0`);
    for (let n = 0; n < 50 && new URL(win.webContents.getURL()).pathname !== '/c/' + id; n++) await new Promise(r => setTimeout(r, 40));
    await new Promise(r => setTimeout(r, 300));
    await page("document.querySelector('[contenteditable]').innerHTML='<p><span>别的对话的草稿</span></p>';void 0");
    await assert.rejects(native.send(hidden, 'Which chat'), e => e.draft.title === 'Original desktop title' && e.message.includes('「Original desktop title」'));
    assert.deepEqual(await native.send(hidden, 'Then mine', '', { draftAction: 'send' }), { accepted: true });
    assert.equal(new URL(win.webContents.getURL()).pathname, '/c/' + hidden);
    console.log('PASS: native CDP titles, exact session sends, duplicate-text receipts, timestamp removal, busy sessions, draft preservation, delayed native input readiness, exact-draft retry and uncertain delivery');
    win.destroy();
    server.close();
    app.exit(0);
}).catch(e => { console.error(e); win?.destroy(); server?.close(); app.exit(1); });
