// Run: node_modules/.bin/electron tests/home-composer-menu-browser.cjs
// Full home renderer, mocked APIs, isolated profile; no model calls or runtime data writes.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), express = require('express');
const root = path.join(__dirname, '..'), frontend = path.join(root, 'frontend');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-popup-menus-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'data');
app.setPath('userData', path.join(temp, 'profile')); app.disableHardwareAcceleration();
let win, server, prefs = { lastDirectory: '', recentDirectories: ['/fixture/privacy-policy', '/fixture/reports'], permissionMode: 'ask' };
let rejectPermission = false, enhanceMode = 'normal', enhanceCalls = [], sessionPages = 0;
const models = [{ id: 'profile:main', name: 'DeepSeek-V4.1-Flash', provider: 'openai-compatible', description: '主连接' }, { id: 'profile:other', name: 'claude-sonnet-4-20250514', provider: 'anthropic', description: '备用连接' }];
const evaluate = code => win.webContents.executeJavaScript(code, true);
const until = code => evaluate(`new Promise((resolve,reject)=>{let n=0;const poll=()=>{if(${code})resolve();else if(++n>250)reject(new Error(${JSON.stringify(code)}));else setTimeout(poll,20)};poll()})`);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function capture(name) { await wait(220); fs.writeFileSync(path.join(temp, name+'.png'), (await win.webContents.capturePage()).toPNG()); }
setTimeout(() => app.exit(1), 60000).unref();
app.whenReady().then(async () => {
    const web = express(); web.use(express.json());
    web.get('/', (_, res) => res.type('html').send(fs.readFileSync(path.join(frontend, 'index.html'), 'utf8').replace('<head>', `<head><script>
        localStorage.setItem('tools_tenant_id','default');localStorage.setItem('tools_role','admin');localStorage.setItem('tools_user','fixture');localStorage.setItem('tools_token','fixture-session');localStorage.setItem('tools_lang','zh-CN');
        window.fixtureIntervals=[];const originalInterval=window.setInterval;window.setInterval=(fn,delay,...args)=>{if(delay>=10000)fixtureIntervals.push({fn,delay});return originalInterval(fn,delay,...args)};
        window.fixtureErrors=[];window.addEventListener('error',e=>fixtureErrors.push(e.message));window.addEventListener('unhandledrejection',e=>fixtureErrors.push(String(e.reason)));
    </script>`)));
    web.use('/api/requirements', (req, _res, next) => { req.user = { username: 'fixture', role: 'readonly', isSuper: false }; next(); }, require('../backend/routes/requirements'));
    web.get('/requirements', (_, res) => res.sendFile(path.join(frontend, 'pages/requirements.html')));
    web.get('/api/custom-tools', (_, res) => res.json([]));
    web.get('/api/auth/me', (_, res) => res.json({ username: 'fixture', role: 'admin', tenantId: 'default' }));
    web.get('/api/app-version', (_, res) => res.json({ version: 'fixture' }));
    web.get('/api/tenants', (_, res) => res.json({ tenants: [{ id: 'default', name: '默认租户' }], activeTenantId: 'default' }));
    web.get('/api/platform-promotions', (_, res) => res.json({ desktopStack: false, rotateSeconds: 15, maxLinks: 3, videos: ['rfc','incentive','eos','guide','aiMonthly','welinkCli','welinkSdk','digitalHuman'].map(id=>({id,enabled:false})), links: [{ id: 'fixture', name: '平台功能介绍', nameEn: 'Platform guide', description: '查看平台使用指南', badge: '资讯', enabled: true, url: 'https://example.test/guide', color: 'teal' }] }));
    web.get('/api/agent-workspace/capability', (_, res) => res.json({ enabled: true, homeDir: '/fixture' }));
    web.get('/api/agent-workspace/prefs', (_, res) => res.json(prefs));
    web.put('/api/agent-workspace/prefs', (req, res) => { if (rejectPermission) return res.status(500).json({ error: 'fixture save failure' }); prefs = { ...prefs, ...req.body }; res.json(prefs); });
    web.get('/api/agent-workspace/suggest', (_, res) => res.json({ exists: true, isDir: true, groups: [] }));
    web.get('/api/ai-settings', (_, res) => res.json({ activeProfileId: 'main', profiles: models.map((model,index)=>({ id: index?'other':'main', name: model.description, model: model.name, provider: model.provider, category: 'chat', isActive: !index, hasApiKey: true, keyLooksValid: true, maskedApiKey: '****', maxOutputTokens: 2048, temperature: .7 })) }));
    web.post('/api/ai/enhance-prompt', (req, res) => { enhanceCalls.push(req.body); if (enhanceMode==='error') return res.status(503).json({code:'AI_PROMPT_FAILED',error:'fixture enhancement failure'});const delay=enhanceMode==='slow'?220:60;setTimeout(()=>{if(!res.destroyed)res.json({prompt:req.body.text+' 明确输出步骤与验证结果。'})},delay); });
    web.get('/api/ai/models', (_, res) => res.json({ models, defaultId: models[0].id, mode: 'direct' }));
    web.get('/api/ai/sessions', (req, res) => { if(Number(req.query.offset)>0)sessionPages++;res.json({ items: Array.from({length:55},(_,index)=>({ id: 'recent-fixture-'+index, title: '研究依据核对 Skill', messageCount: 2, firstQuestion:'创建研究依据核对 Skill，检查结论与依据是否对应、口径是否一致，缺依据如何标注；交付一个含名称、说明、触发条件和步骤的 SKILL.md，不安装。',updatedAt:'2026-11-02T09:00:00Z' })).slice(Number(req.query.offset)||0,(Number(req.query.offset)||0)+(Number(req.query.limit)||40)) }); });
    web.post('/api/ai/uploads', (_,res)=>res.json({files:[{name:'notes.txt',path:'/fixture/uploads/notes.txt',size:14}]}));
    web.get('/api/ai/skills', (_, res) => res.json({ items: Array.from({length:8},(_,index)=>({id:'skill-'+index,name:'研究依据核对 '+index,nameEn:'Research check '+index,description:'核对结论与依据，检查口径与真实数据',descriptionEn:'Review research evidence and real data'})) }));
    web.get('/api/friend-links',(_,res)=>res.json({links:[{id:'docs',name:'资料中心',nameEn:'Documentation',url:'https://example.test/docs',icon:'D'},{id:'support',name:'服务支持',nameEn:'Support',url:'https://example.test/support',icon:'S'},...Array.from({length:18},(_,index)=>({id:'extra-'+index,name:'外部工具 '+index,nameEn:'External tool '+index,url:'https://example.test/tool/'+index,icon:'E'}))],statuses:{docs:{status:'online'},support:{status:'unknown'}},probeIntervalMinutes:30}));
    web.get(['/api/recent-nav','/api/upload/history'], (_, res) => res.json([]));
    web.use('/api', (_, res) => res.json({ items: [] }));
    web.use(express.static(frontend));
    server = await new Promise(resolve => { const listener = web.listen(0, '127.0.0.1', () => resolve(listener)); });
    win = new BrowserWindow({ show: false, width: 1440, height: 1000, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    await until('!!window.HomeComposer&&!!document.querySelector(".dc-permission-picker")&&!!document.querySelector(".v2-suggest-item")&&!!window.HomePromoPlayer');

    await until('v2Avatar.querySelector("img")?.naturalWidth === 32');
    await evaluate('v2Avatar.querySelector("img").dispatchEvent(new Event("error"))');
    await until('v2Avatar.querySelector("img")?.naturalWidth === 1024');
    await evaluate(`document.getAnimations().forEach(a=>{try{a.finish()}catch{}})`);await wait(220);
    await evaluate(`v2UserBtn.click();true`);
    assert.equal(await evaluate(`document.querySelector('.v2-account').classList.contains('is-open')`),true);
    await evaluate(`document.querySelector('.v2-account-head').click();true`);
    assert.equal(await evaluate(`document.querySelector('.v2-account').classList.contains('is-open')`),true,'inside click keeps menu open');
    await evaluate(`dcInput.addEventListener('click',e=>e.stopPropagation(),{once:true});dcInput.click();true`);
    assert.equal(await evaluate(`document.querySelector('.v2-account').classList.contains('is-open')`),false,'outside click closes even if target stops propagation');
    assert.equal(await evaluate(`v2UserBtn.getAttribute('aria-expanded')`),'false');
    await evaluate(`v2UserBtn.click();v2UserBtn.click();true`);
    assert.equal(await evaluate(`document.querySelector('.v2-account').classList.contains('is-open')`),false,'avatar still toggles menu');
    // 宽屏模式：账号菜单里的开关，打开后对话列变宽、记在本浏览器，菜单保持打开便于来回切换
    await evaluate(`localStorage.removeItem('tools_home_wide');document.documentElement.classList.remove('v2-wide');document.body.classList.add('dc-chatting');v2UserBtn.click();true`);
    const narrow = await evaluate(`parseFloat(getComputedStyle(document.querySelector('.dc')).getPropertyValue('--dc-col'))||getComputedStyle(document.querySelector('.dc')).getPropertyValue('--dc-col')`);
    assert.match(String(narrow), /960px/, 'default non-wide column is relaxed to 960px; was ' + narrow);
    assert.equal(await evaluate(`document.querySelector('.v2-account [data-v2-do="wide"]').getAttribute('aria-checked')`),'false');
    await evaluate(`document.querySelector('.v2-account [data-v2-do="wide"]').click();true`);await wait(50);
    assert.equal(await evaluate(`document.documentElement.classList.contains('v2-wide')&&localStorage.getItem('tools_home_wide')==='1'`),true,'wide mode is applied and remembered');
    assert.equal(await evaluate(`document.querySelector('.v2-account').classList.contains('is-open')&&document.querySelector('.v2-account [data-v2-do="wide"]').getAttribute('aria-checked')`),'true','menu stays open showing the switch on');
    assert.match(await evaluate(`getComputedStyle(document.querySelector('.dc')).getPropertyValue('--dc-col')`),/1320px/,'wide mode widens the chat column; was '+narrow);
    // 欢迎页（非会话中）同样生效，且在 1440-1599 常见笔记本分辨率下不被覆盖
    await evaluate(`document.body.classList.remove('dc-chatting');true`);
    assert.match(await evaluate(`getComputedStyle(document.querySelector('.dc')).getPropertyValue('--dc-col')`),/1320px/,'wide mode widens home welcome column as well');
    await evaluate(`document.querySelector('.v2-account [data-v2-do="wide"]').click();true`);await wait(50);
    assert.equal(await evaluate(`!document.documentElement.classList.contains('v2-wide')&&localStorage.getItem('tools_home_wide')==='0'`),true,'wide mode turns back off');
    assert.match(await evaluate(`getComputedStyle(document.querySelector('.dc')).getPropertyValue('--dc-col')`),/960px/,'non-wide home column returns to 960px');
    await evaluate(`HomeShell.closePop();true`);
    await win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
    await evaluate(`new Promise(resolve=>{const f=document.createElement('iframe');f.id='outsideMenuFrame';f.style.cssText='position:fixed;right:20px;top:120px;width:240px;height:120px;z-index:100';f.srcdoc='<button style="width:200px;height:80px">Embedded tool</button>';f.onload=resolve;document.body.append(f)})`);
    await evaluate(`v2UserBtn.focus();v2UserBtn.click();true`);
    const framePoint=await evaluate(`(()=>{const r=outsideMenuFrame.getBoundingClientRect();return {x:Math.round(r.left+40),y:Math.round(r.top+40)}})()`);
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...framePoint});
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...framePoint});
    await until(`!document.querySelector('.v2-account').classList.contains('is-open')`);
    await evaluate(`outsideMenuFrame.remove();true`);
    win.webContents.debugger.detach();
    const visible=selector=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return r.top>=0&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&e.contains(document.elementFromPoint(r.x+15,r.y+15))})()`);
    await evaluate(`dcInput.value='@';dcInput.dispatchEvent(new Event('input',{bubbles:true}));true`);
    await until('!dcSkillMenu.hidden');
    await evaluate(`dcAttach.click();document.querySelector('[data-composer-action="skills"]').click();true`);
    await until('document.querySelectorAll("[data-composer-skill]").length===8');
    assert.equal(await evaluate('dcSkillMenu.hidden'),true,'manual menu suppresses the @ completion menu');
    assert.equal(await evaluate('dcInput.value'),'@','opening the menu never inserts into the draft');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("[data-composer-skill]")).flexDirection'),'row');
    assert.ok(await evaluate('document.querySelector("[data-composer-skill]").offsetHeight<=50'),'compact one-row icon + name/description');
    assert.ok(await visible('#dcAttachSubmenu'));
    await capture('compact-skills');
    await evaluate(`document.querySelector('[data-composer-action="connectors"]').click();true`);await wait(180);
    assert.equal(await evaluate('dcAttachMenu.hidden'),true);assert.equal(await evaluate('dcSkillMenu.hidden'),true);
    assert.ok(await visible('.dc-connector-popover'),'connector first row remains visible');
    await evaluate('HomeAgentDiscussion.closePicker();dcInput.click();true');await until('!dcSkillMenu.hidden');
    await evaluate(`dcInput.value='';dcInput.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-v2-flyout="more"]').click();true`);
    await until('!!document.querySelector(".v2-flyout.is-open [data-v2-do=links]")');
    await evaluate('document.querySelector(".v2-flyout.is-open [data-v2-do=links]").click()');
    await until('!!document.querySelector("#v2LinksSubmenu.is-open [data-friend-link-id=docs]")');
    assert.equal(await evaluate('homeLinksPop.hidden'),true,'legacy dark popup stays closed');
    assert.equal(await evaluate('!!document.querySelector(".v2-flyout.is-open")'),true,'parent More menu stays open');
    assert.ok(await visible('#v2LinksSubmenu'));
    assert.equal(await evaluate('document.querySelectorAll(".friend-links-list").length'),1,'live status list is moved, not copied');
    assert.equal(await evaluate('document.querySelector("#v2LinksSubmenu [data-friend-link-id=docs]").getAttribute("href")'),'https://example.test/docs');
    const light=await evaluate('getComputedStyle(v2LinksSubmenu).backgroundColor');assert.equal(light,'rgb(255, 255, 255)');
    await capture('friend-links-light');
    await evaluate('document.querySelector("#v2LinksSubmenu #friendLinksToggle").click()');await wait(100);
    assert.equal(await evaluate('document.querySelectorAll("#v2LinksSubmenu .friend-link:not([hidden])").length'),20);
    assert.ok(await visible('#v2LinksSubmenu'),'expanded live list also stays in viewport');
    await evaluate(`v2LinksSubmenu.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true`);
    assert.equal(await evaluate('v2LinksSubmenu.classList.contains("is-open")'),false);assert.equal(await evaluate('!!document.querySelector(".v2-flyout.is-open")'),true);
    await evaluate('HomeShell.closePop();document.documentElement.dataset.theme="dark";ToolsI18n.setLanguage("en-US");HomeShell.openLinks();true');await wait(100);
    assert.ok(await visible('#v2LinksSubmenu'));assert.notEqual(await evaluate('getComputedStyle(v2LinksSubmenu).backgroundColor'),light);
    await capture('friend-links-dark');
    win.setContentSize(390,844);await wait(180);
    await evaluate('document.body.classList.add("v2-side-collapsed");HomeShell.openLinks();true');await wait(180);
    assert.ok(await visible('#v2LinksSubmenu'));assert.equal(await evaluate('v2LinksSubmenu.classList.contains("is-stacked")'),true);
    await capture('friend-links-narrow');
    await evaluate('v2LinksSubmenu.querySelector(".v2-links-back").click()');
    assert.equal(await evaluate('v2LinksSubmenu.classList.contains("is-open")'),false);
    assert.equal(await evaluate('!!document.querySelector(".v2-flyout.is-open")'),true);
    await evaluate(`HomeShell.closePop();localStorage.setItem('tools_role','readonly');document.getElementById('v2UserBtn').click();true`);
    assert.equal(await evaluate(`document.querySelectorAll('.v2-account [data-v2-do="checkUpdate"]').length`),1,'manual update entry is available to every desktop user');
    assert.equal(await evaluate(`document.querySelectorAll('.v2-account [data-v2-do="feedback"]').length`),1);
    await capture('account-update-feedback');
    await evaluate(`document.querySelector('.v2-account [data-v2-do="feedback"]').click();true`);
    assert.equal(await evaluate(`document.querySelector('#tools-dialog-title').textContent`),'Feedback');
    assert.ok(await visible('.tools-dialog'),'feedback fits narrow home renderer');
    await capture('feedback-home-narrow');
    await evaluate(`(() => {
        const area = document.querySelector('.tools-dialog textarea');
        area.value = 'Test feedback';
        area.dispatchEvent(new Event('input'));
        const file = document.querySelector('.tools-dialog input[type=file]');
        const transfer = new DataTransfer();
        transfer.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0VsAAAAASUVORK5CYII='), c => c.charCodeAt(0))], 'feedback.png', { type: 'image/png' }));
        file.files = transfer.files;
        file.dispatchEvent(new Event('change'));
        document.querySelector('.tools-dialog [data-submit]').click();
    })()`);
    await until(`document.querySelector('.tools-dialog-status').textContent.includes('Posted to the requests board')`);
    await evaluate(`document.querySelector('.tools-dialog-close').click();document.getElementById('v2UserBtn').click();document.querySelector('.v2-account [data-v2-do="checkUpdate"]').click();true`);
    assert.ok(await evaluate(`document.querySelector('.tools-dialog').textContent.includes('desktop app')`));
    await evaluate(`document.querySelector('.tools-dialog-close')?.click();HomeShell.closePop();true`);
    // 发现应用菜单：右键应用条目弹出统一右键菜单（置顶“在当前页打开 / 在新标签页打开 / 复制链接”），左键点击自动关闭浮层
    await evaluate(`window.HomeWorkspace = window.HomeWorkspace || {}; window.HomeWorkspace.getTools = () => [{ id: 'custom:f12-to-extension', title: 'F12扩展打包', href: '/tools/f12-to-extension', group: '推荐' }]; true`);
    await evaluate(`document.getElementById('v2DiscoverBtn').click(); true`);
    await until(`document.querySelector('.v2-discover').classList.contains('is-open')`);
    assert.equal(await evaluate(`document.querySelector('.v2-discover').classList.contains('is-open')`), true);
    const ctxState = await evaluate(`(() => {
        const row = document.querySelector('.v2-discover a.v2-app');
        const rect = row.getBoundingClientRect();
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 40, clientY: rect.top + 12 }));
        const menu = document.querySelector('.tool-context-menu');
        const actions = menu ? [...menu.querySelectorAll('[data-tool-action]')].map(b => b.dataset.toolAction) : [];
        return {
            menuOpen: Boolean(menu && HomeToolMenu.isOpen()),
            discoverOpen: document.querySelector('.v2-discover').classList.contains('is-open'),
            highlighted: row.classList.contains('is-context-open'),
            topActions: actions.slice(0, 3)
        };
    })()`);
    assert.deepEqual(ctxState, {
        menuOpen: true,
        discoverOpen: true,
        highlighted: true,
        topActions: ['open', 'external', 'copyLink']
    }, 'right-clicking an app in Discover opens context menu with navigation actions on top');
    // 第一次按 Esc 仅关闭右键菜单，发现应用浮层保持打开
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
    assert.deepEqual(await evaluate(`({ menu: HomeToolMenu.isOpen(), discover: document.querySelector('.v2-discover').classList.contains('is-open'), hl: document.querySelector('.v2-discover a.v2-app').classList.contains('is-context-open') })`), { menu: false, discover: true, hl: false });
    // 右键选择“在新标签页打开”会使用 standalone 链接打开新标签并收起发现应用浮层
    const newTabResult = await evaluate(`(() => {
        const prevOpen = window.open;
        let opened = null;
        window.open = (url) => { opened = url; return null; };
        try {
            const row = document.querySelector('.v2-discover a.v2-app');
            const rect = row.getBoundingClientRect();
            row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 40, clientY: rect.top + 12 }));
            document.querySelector('.tool-context-menu [data-tool-action="external"]').click();
            return {
                opened,
                menuOpen: HomeToolMenu.isOpen(),
                discoverOpen: document.querySelector('.v2-discover').classList.contains('is-open')
            };
        } finally {
            window.open = prevOpen;
        }
    })()`);
    assert.equal(newTabResult.menuOpen, false, 'clicking external closes context menu');
    assert.equal(newTabResult.discoverOpen, false, 'clicking external closes discover popover');
    assert.ok(String(newTabResult.opened || '').includes('standalone=1'), 'external action opens standalone tab URL');
    // 重新打开后左键点击条目仍正常关闭浮层
    await evaluate(`document.getElementById('v2DiscoverBtn').click(); true`);
    await until(`document.querySelector('.v2-discover').classList.contains('is-open')`);
    await evaluate(`document.querySelector('.v2-discover a.v2-app').click(); true`);
    await until(`!document.querySelector('.v2-discover').classList.contains('is-open')`);
    assert.equal(await evaluate(`document.querySelector('.v2-discover').classList.contains('is-open')`), false, 'clicking a tool in discover menu closes the popover');
    await evaluate(`HomeToolFrame?.close?.(); true`);
    // 左下角用户栏：普通用户不展示流光与皇冠；管理员/超级管理员保留头像流光与皇冠，角色徽章仅在点开菜单顶部展示避免重复
    await evaluate(`localStorage.setItem('tools_role','readonly');window.dispatchEvent(new CustomEvent('tools:authchange'));true`);
    assert.deepEqual(await evaluate(`({a:v2UserBtn.classList.contains('is-admin'),s:v2UserBtn.classList.contains('is-superadmin'),b:v2RoleBadge.hidden,c:v2AvatarCrest.hidden})`), { a: false, s: false, b: true, c: true });
    await evaluate(`localStorage.setItem('tools_role','admin');localStorage.setItem('tools_super','0');ToolsI18n.setLanguage('zh-CN');window.dispatchEvent(new CustomEvent('tools:authchange'));v2UserBtn.click();true`);
    assert.deepEqual(await evaluate(`({a:v2UserBtn.classList.contains('is-admin'),s:v2UserBtn.classList.contains('is-superadmin'),b:v2RoleBadge.hidden,c:v2AvatarCrest.hidden,pt:document.querySelector('.v2-account-head.is-admin .v2-role-badge')?.textContent.trim()})`), { a: true, s: false, b: true, c: true, pt: '管理员' });
    await evaluate(`localStorage.setItem('tools_super','1');window.dispatchEvent(new CustomEvent('tools:authchange'));true`);
    assert.deepEqual(await evaluate(`({a:v2UserBtn.classList.contains('is-admin'),s:v2UserBtn.classList.contains('is-superadmin'),b:v2RoleBadge.hidden,c:v2AvatarCrest.hidden,pt:document.querySelector('.v2-account-head.is-superadmin .v2-role-badge')?.textContent.trim()})`), { a: true, s: true, b: true, c: false, pt: '超级管理员' });
    await evaluate(`ToolsI18n.setLanguage('en-US');true`);
    assert.deepEqual(await evaluate(`({b:v2RoleBadge.hidden,pt:document.querySelector('.v2-account-head.is-superadmin .v2-role-badge')?.textContent.trim()})`), { b: true, pt: 'Super Admin' });
    await evaluate(`HomeShell.closePop();true`);
    assert.deepEqual(await evaluate('fixtureErrors'),[]);
    await win.loadURL(`http://127.0.0.1:${server.address().port}/requirements`);
    await until(`Array.from(document.querySelectorAll('.req-title')).some(node => node.textContent === 'Test feedback')`);
    await evaluate(`Array.from(document.querySelectorAll('.req-title')).find(node => node.textContent === 'Test feedback').closest('.req-card').click()`);
    await until(`document.querySelector('#reqImagesList img')?.naturalWidth === 1`);
    console.log('PASS compact/exclusive Skill menu, independent @ completion, visible connectors, live cascading friend links, account update/feedback actions with light/dark/English/narrow bounds. Screenshots: '+temp);
    win.destroy();server.close();app.exit(0);
}).catch(error=>{console.error(error);win?.destroy();server?.close();app.exit(1)});
