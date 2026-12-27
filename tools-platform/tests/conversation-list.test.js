const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'conversation-list-'));process.env.TOOLS_DATA_DIR=path.join(temp,'data');process.env.TOOLS_REPORT_DATA_DIR=path.join(temp,'reports');
const repo=require('../backend/models/conversation-list-repository'),chat=require('../backend/models/ai-chat-repository'),db=require('../backend/models/app-db'),{runWithTenant}=require('../backend/models/tenant-context');
test('list preferences persist independent fields and enforce owner, source and tenant boundaries',async t=>{
 t.after(async()=>{await db.closeDatabase();fs.rmSync(temp,{recursive:true,force:true})});
 const id=await chat.addMessage({owner:'alice',role:'user',content:'question'});
 await repo.save('alice',{source:'mine',id,pinned:true,title:'My title'});await repo.save('alice',{source:'mine',id,archived:true});
 const saved=(await repo.list('alice'))[0];assert.equal(saved.pinned,1);assert.equal(saved.archived,1);assert.equal(saved.title,'My title');
 const owned=await chat.listOwnedSessions({owner:'alice'});assert.equal(owned[0]?.pinned,true);
 await assert.rejects(repo.save('bob',{source:'mine',id,pinned:true}),e=>e.statusCode===403);
 for(const source of ['welink','weixin','desktop:codex','desktop:claudecode','desktop:antigravity'])await repo.save('alice',{source,id:'same',hidden:true});
 await repo.save('alice',{source:'mine',id:'desktop:codex:test-session',pinned:true});
 const codexPin=(await repo.list('alice')).find(p=>p.source==='mine'&&p.id==='desktop:codex:test-session');
 assert.equal(codexPin?.pinned,1);
 assert.equal((await repo.list('alice')).length,7);assert.deepEqual(await repo.list('bob'),[]);
 await runWithTenant('list-isolated',async()=>{assert.deepEqual(await repo.list('alice'),[]);await repo.save('alice',{source:'weixin',id:'same',pinned:true});});
 assert.equal((await repo.list('alice')).find(p=>p.source==='weixin').pinned,0);
 for(const patch of [{source:'unknown',id:'x',pinned:true},{source:'weixin',id:'x',pinned:'true'},{source:'weixin',id:'x',owner:'bob',hidden:true},{source:'weixin',id:'x',title:'x'.repeat(161)}])await assert.rejects(repo.save('alice',patch),e=>e.statusCode===400);
 // Sorting is atomic, account/tenant scoped, and retains filtered-out slots.
 for(const name of ['sort-a','sort-b','sort-c'])await repo.save('alice',{source:'weixin',id:name,pinned:true});
 await repo.reorder('alice',{source:'weixin',order:['sort-a','sort-b','sort-c']});
 await repo.reorder('alice',{source:'weixin',order:['sort-c','sort-a']});
 const pinOrder=async()=> (await repo.list('alice')).filter(p=>p.source==='weixin'&&p.pinned).sort((a,b)=>a.pin_order-b.pin_order).map(p=>p.id);
 assert.deepEqual(await pinOrder(),['sort-c','sort-b','sort-a']);
 await repo.save('alice',{source:'weixin',id:'sort-c',title:'Renamed'});
 assert.deepEqual(await pinOrder(),['sort-c','sort-b','sort-a']);
 for(const order of [['sort-a','sort-a'],['sort-a','missing'],['sort-a'],['sort-a',123]])await assert.rejects(repo.reorder('alice',{source:'weixin',order}),e=>e.statusCode===400);
 await assert.rejects(repo.reorder('bob',{source:'weixin',order:['sort-a','sort-b']}),e=>e.statusCode===400);
 await runWithTenant('list-isolated',async()=>{await assert.rejects(repo.reorder('alice',{source:'weixin',order:['sort-a','sort-b']}),e=>e.statusCode===400);assert.equal((await repo.list('alice'))[0].pin_order,null);});
 assert.deepEqual(await pinOrder(),['sort-c','sort-b','sort-a']);
 assert.equal(await chat.deleteSession(id,{owner:'alice'}),true);assert.equal((await repo.list('alice')).some(p=>p.source==='mine'&&p.id===id),false,'deleting an owned chat removes its metadata too');
});
test('coarse groups cover calendar day boundaries and keep pins, archives, titles and invalid dates distinct',()=>{
 const listeners={},storage={getItem:k=>k==='tools_lang'?'en-US':null},window={addEventListener(){},ToolsI18n:{getLanguage:()=> 'en-US'}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../frontend/js/home/conversation-list.js'),'utf8'),{window,localStorage:storage,sessionStorage:storage,document:{readyState:'loading',addEventListener:(k,f)=>listeners[k]=f},Date,Map,WeakMap,Set,CustomEvent:class{}});
 const {bucket}=window.HomeConversationList,now=new Date(2026,9,26,12);
 for(const [age,label]of [[0,'recent'],[2,'recent'],[3,'three'],[6,'three'],[7,'week'],[29,'week'],[30,'month'],[300,'month']]){const date=new Date(2026,9,26-age,23);assert.equal(bucket(date.toISOString(),now),label)}
 assert.equal(bucket(null,now),'unknown');assert.equal(bucket('broken',now),'unknown');
});
test('Antigravity sidebar timestamps provide real coarse group dates instead of synchronization time',()=>{
 const {sidebarTime}=require('../backend/models/desktop-agents/antigravity-cdp'),now=Date.UTC(2026,9,26,12);
 assert.equal(sidebarTime('4d',now),new Date(now-4*86400000).toISOString());assert.equal(sidebarTime('1mo',now),new Date(now-30*86400000).toISOString());assert.equal(sidebarTime('Yesterday',now),new Date(now-86400000).toISOString());assert.equal(sidebarTime('unknown',now),null);
});
test('Antigravity local sqlite backfill enriches missing sidebar times for active and unread chats',async t=>{
 const sqlite3=require('sqlite3');
 const {antigravityTimestamps}=require('../backend/models/desktop-agents/catalog');
 const agDir=fs.mkdtempSync(path.join(os.tmpdir(),'ag-test-'));
 t.after(()=>fs.rmSync(agDir,{recursive:true,force:true}));
 process.env.ANTIGRAVITY_APP_DATA_DIR=agDir;
 t.after(()=>delete process.env.ANTIGRAVITY_APP_DATA_DIR);
 const dbPath=path.join(agDir,'conversation_summaries.db');
 const db=new sqlite3.Database(dbPath);
 await new Promise((res,rej)=>db.run('CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, last_modified_time TEXT, last_user_input_time TEXT)',err=>err?rej(err):res()));
 await new Promise((res,rej)=>db.run("INSERT INTO conversation_summaries VALUES ('c1', '2026-10-26 20:00:00.000000+00:00', '2026-10-26 19:50:00.000000+00:00')",err=>err?rej(err):res()));
 await new Promise(res=>db.close(res));
 const map=await antigravityTimestamps(['c1','c2']);
 assert.equal(map.get('c1'),'2026-10-26T20:00:00.000Z');
 assert.equal(map.has('c2'),false);
});

test('source filters combine with status and time across unified, desktop and channel lists',()=>{
 const events={},storage={getItem:()=>null};
 let channels=[{id:'weixin',label:'微信'},{id:'welink',label:'WeLink'}],providers=[{id:'codex',label:'Codex'}];
 const window={addEventListener:(name,fn)=>events[name]=fn,dispatchEvent(){},HomeDesktopAgents:{enabledProviders:()=>providers},HomeWelinkThreads:{channels:()=>channels}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../frontend/js/home/conversation-list.js'),'utf8'),{window,localStorage:storage,sessionStorage:storage,document:{readyState:'loading',addEventListener(){}},Date,Map,WeakMap,Set,CustomEvent:class{}});
 const api=window.HomeConversationList,now=new Date().toISOString(),item={_sourceType:'codex',cwd:'/workspace',updatedAt:now};
 assert.deepEqual(Array.from(api.getSources(),s=>s.id),['mine','codex','weixin','welink']);
 api.setFilter({source:'codex',status:'workspace',time:'today'});
 assert.equal(api.passesFilter(item,{},{}),true);
 assert.equal(api.passesFilter({...item,_sourceType:'mine'},{},{}),false);
 assert.equal(api.passesFilter({...item,cwd:''},{},{}),false);
 assert.equal(api.passesFilter({...item,cwd:'/tmp/dragon-claw-scratch/5926f323fced0775'},{},{}),false);
 assert.equal(api.passesFilter({...item,agent:{root:'/data/scratch/abc'}},{},{}),false);
 assert.equal(api.passesFilter({...item,updatedAt:'2000-01-01T00:00:00Z'},{},{}),false);
 api.setFilter({status:'all',time:'all'});
 assert.equal(api.passesFilter({}, {}, {source:'desktop:codex'}),true);
 api.setFilter({source:'disabled-provider'});assert.equal(api.getFilter().source,'codex');
 providers=[];events['home:desktop-agents-ready']();assert.equal(api.getFilter().source,'all');
 api.setFilter({source:'weixin',status:'group'});
 assert.equal(api.passesFilter({kind:'group'},{},{source:'weixin'}),true);
 assert.equal(api.passesFilter({kind:'group',channel:'welink'},{},{source:'mine'}),false);
 channels=[{id:'welink'}];events['tools:channels-updated']();assert.equal(api.getFilter().source,'all');
 assert.equal(api.getFilter().status,'group');
});

test('third-party desktop agents and channel chats notice users on rename attempt without network error', async () => {
 const alerts = [];
 let promptCalled = false, requestCalled = false;
 const window = {
  addEventListener() {},
  dispatchEvent() {},
  AppDialog: {
   alert: async (msg, opts) => { alerts.push({ msg, opts }); },
   prompt: async () => { promptCalled = true; return 'New Title'; }
  },
  fetch: async () => { requestCalled = true; return { ok: true, json: async () => ({}) }; }
 };
 const storage = { getItem: k => k === 'tools_user' ? 'alice' : null };
 const mockDoc = {
  readyState: 'complete',
  documentElement: { dataset: {} },
  addEventListener: () => {},
  createElement: () => ({ addEventListener() {}, setAttribute() {}, append() {}, before() {} }),
  body: { append() {} }
 };
 vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../frontend/js/home/conversation-list.js'), 'utf8'), {
  window, fetch: window.fetch, localStorage: storage, sessionStorage: storage, document: mockDoc, Date, Map, WeakMap, Set, CustomEvent: class {}
 });
 const api = window.HomeConversationList;
 requestCalled = false;

 // 1. 测试三方 Agent 会话（如 antigravity）触发重命名
 const agentItem = { id: 'session-123', _sourceType: 'antigravity', title: '增强 DragonClaw页面上下文问答' };
 const config = { source: 'mine', items: [agentItem], id: s => s.id, title: s => s.title };
 await api._action(config, agentItem, 'rename');
 assert.equal(alerts.length, 1);
 assert.match(alerts[0].msg, /第三方 Agent 对话名称由原客户端管理，暂不支持重命名/);
 assert.equal(promptCalled, false);
 assert.equal(requestCalled, false);

 // 2. 测试外部频道会话（如 weixin）触发重命名
 const channelItem = { id: 'wx-123', _sourceType: 'weixin', title: '客户技术支持群' };
 await api._action(config, channelItem, 'rename');
 assert.equal(alerts.length, 2);
 assert.match(alerts[1].msg, /外部频道对话名称由原客户端管理，暂不支持重命名/);
 assert.equal(promptCalled, false);
 assert.equal(requestCalled, false);

 // 3. 测试平台原生 Dragon Claw 会话触发重命名
 const mineItem = { id: 'chat-999', _sourceType: 'mine', title: '平台数据排查' };
 await api._action(config, mineItem, 'rename');
 assert.equal(promptCalled, true);
 assert.equal(requestCalled, true);
});

test('timestamp parser treats SQLite UTC string consistently with ISO strings across midnight boundaries', () => {
 const window = { addEventListener() {}, dispatchEvent() {} };
 vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../frontend/js/home/conversation-list.js'), 'utf8'), {
  window, localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null },
  document: { readyState: 'complete', documentElement: { dataset: {} }, addEventListener: () => {} },
  Date, Map, WeakMap, Set, CustomEvent: class {}
 });
 const { stamp } = window.HomeConversationList;
 // 模拟场景：
 // 对话 A: 昨天 21:50 UTC (本地 23:50，三方 Agent ISO 格式)
 // 对话 B: 今天 22:42 UTC (本地 00:42，SQLite CURRENT_TIMESTAMP 格式 "YYYY-MM-DD HH:MM:SS")
 const agentIsoTime = '2026-11-05T21:50:22.885Z';
 const sqliteUtcTime = '2026-11-05 22:42:21';
 const timeA = stamp(agentIsoTime);
 const timeB = stamp(sqliteUtcTime);
 assert.equal(Number.isNaN(timeA), false);
 assert.equal(Number.isNaN(timeB), false);
 // 对话 B (22:42 UTC) 应比 对话 A (21:50 UTC) 更新
 assert.ok(timeB > timeA, `Expected ${sqliteUtcTime} (${timeB}) to be newer than ${agentIsoTime} (${timeA})`);
});

test('Antigravity local storage catalog reads conversation list, busy status, and full transcript with usage rounds without invented decode timing', async t => {
 const sqlite3 = require('sqlite3');
 const { antigravity, antigravityBusyIds, antigravityTranscript } = require('../backend/models/desktop-agents/catalog');
 const agDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-local-'));
 t.after(() => fs.rmSync(agDir, { recursive: true, force: true }));
 process.env.ANTIGRAVITY_APP_DATA_DIR = agDir;
 t.after(() => delete process.env.ANTIGRAVITY_APP_DATA_DIR);

 const convId = '11111111-2222-3333-4444-555555555555';
 const subId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
 const nowIso = new Date().toISOString();
 const dbPath = path.join(agDir, 'conversation_summaries.db');
 const db = new sqlite3.Database(dbPath);
 await new Promise((res, rej) => db.run(
  'CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, status TEXT, last_modified_time TEXT, last_user_input_time TEXT, workspace_uris TEXT, parent_conversation_id TEXT, killed INTEGER, not_fully_idle INTEGER)',
  err => err ? rej(err) : res()
 ));
 await new Promise((res, rej) => db.run(
  `INSERT INTO conversation_summaries VALUES ('${convId}', '优化右侧工作区面板', '预览文本', 'CASCADE_RUN_STATUS_RUNNING', '${nowIso}', '${nowIso}', '["file:///Volumes/512G/project"]', '', 0, 1)`,
  err => err ? rej(err) : res()
 ));
 await new Promise((res, rej) => db.run(
  `INSERT INTO conversation_summaries VALUES ('${subId}', 'Subagent task', '', 'CASCADE_RUN_STATUS_IDLE', '${nowIso}', '${nowIso}', '[]', '${convId}', 0, 0)`,
  err => err ? rej(err) : res()
 ));
 await new Promise(res => db.close(res));

 const logDir = path.join(agDir, 'brain', convId, '.system_generated', 'logs');
 const mediaDir = path.join(agDir, 'brain', convId, '.user_uploaded');
 fs.mkdirSync(logDir, { recursive: true });
 fs.mkdirSync(mediaDir, { recursive: true });
 const imgPath = path.join(mediaDir, 'shot.png');
 fs.writeFileSync(imgPath, 'png');
 const steps = [
  { step_index: 1, type: 'USER_INPUT', created_at: '2026-11-07T12:00:00Z', content: '<USER_REQUEST>\n检查这段代码\n</USER_REQUEST>\n<USER_SETTINGS_CHANGE>\nThe user changed `Model Selection` from Gemini 3.0 Flash to Gemini 3.1 Pro (High).\n</USER_SETTINGS_CHANGE>', media: [{ mime_type: 'image/png', uri: imgPath }] },
  { step_index: 2, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-11-07T12:00:01Z', thinking: '先读取文件', input_tokens: 1000, cache_read_tokens: 500, output_tokens: 200, tool_calls: [{ name: 'read_file' }] },
  { step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-11-07T12:00:05Z', content: '已经修复完成。', input_tokens: 1600, cache_read_tokens: 400, output_tokens: 100 },
  // 真实日志里出现过空的旧值（"from  to X"），不能把后面的 "No need to comment ..." 当成模型名
  { step_index: 4, type: 'USER_INPUT', created_at: '2026-11-07T12:01:00Z', content: '<USER_REQUEST>\n继续\n</USER_REQUEST>\n<USER_SETTINGS_CHANGE>\nThe user changed setting `Model Selection` from  to Gemini 3.8 Flash (High). No need to comment on this change if the user doesn\'t ask about it. If reporting what model you are, please use a human readable name instead of the exact string.\n</USER_SETTINGS_CHANGE>' },
  { step_index: 5, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-11-07T12:01:02Z', content: '好的。', input_tokens: 900, output_tokens: 50 }
 ];
 fs.writeFileSync(path.join(logDir, 'transcript_full.jsonl'), steps.map(s => JSON.stringify(s)).join('\n') + '\n');

 const list = await antigravity(10);
 assert.equal(list.length, 1);
 assert.equal(list[0].id, convId);
 assert.equal(list[0].title, '优化右侧工作区面板');
 assert.equal(list[0].cwd, '/Volumes/512G/project');

 const busy = await antigravityBusyIds();
 assert.deepEqual([...busy], [convId]);

 const res = await antigravityTranscript(list[0]);
 assert.equal(res.available, true);
 const messages = res.items;
 assert.equal(messages.length, 4);
 assert.equal(messages[0].role, 'user');
 assert.equal(messages[0].content, '检查这段代码');
 assert.equal(messages[0].attachments.length, 1);
 assert.equal(messages[1].role, 'assistant');
 assert.equal(messages[1].content, '已经修复完成。');
 assert.equal(messages[1].rounds.length, 2);
 assert.equal(messages[1].rounds[0].model, 'Gemini 3.1 Pro (High)');
 assert.equal(messages[1].rounds[0].inputTokens, 1500);
 assert.equal(messages[1].rounds[0].outputTokens, 200);
 assert.equal(messages[1].rounds[0].tps, null);
 assert.equal(messages[1].rounds[0].timingEstimated, true);
 assert.equal(messages[1].rounds[0].cachedInputTokens, 500);
 assert.equal(messages[3].rounds[0].model, 'Gemini 3.8 Flash (High)');
});

test('the history list opens on data from before pinned chats could be ordered', async () => {
 const appDb = require('../backend/models/app-db');
 await runWithTenant('before-pin-order', async () => {
  const older = await chat.addMessage({ owner: 'early', role: 'user', content: 'older pinned chat' });
  const newer = await chat.addMessage({ owner: 'early', role: 'user', content: 'newer chat' });
  await appDb.run("CREATE TABLE conversation_list_preferences(owner TEXT NOT NULL,source TEXT NOT NULL,item_id TEXT NOT NULL,pinned INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0,hidden INTEGER NOT NULL DEFAULT 0,title TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(owner,source,item_id))");
  await appDb.run("INSERT INTO conversation_list_preferences(owner,source,item_id,pinned) VALUES('early','mine',?,1)", [older]);
  assert.deepEqual((await chat.listOwnedSessions({ owner: 'early', pagePath: '/' })).map(item => item.id), [older, newer]);
 });
});

test('older pinned conversations remain on page 1 when newer unpinned sessions exceed page limit', async t => {
 const localDb = require('../backend/models/app-db');
 const oldPinnedA = await chat.addMessage({ owner: 'pin-pager', role: 'user', content: 'early pinned topic alpha' });
 const oldPinnedB = await chat.addMessage({ owner: 'pin-pager', role: 'user', content: 'early pinned topic beta' });
 const archivedPin = await chat.addMessage({ owner: 'pin-pager', role: 'user', content: 'archived pinned topic' });
 await repo.save('pin-pager', { source: 'mine', id: oldPinnedA, pinned: true, title: '🏥 埃及就医' });
 await repo.save('pin-pager', { source: 'mine', id: oldPinnedB, pinned: true, title: '🍚 餐饮小秘' });
 await repo.save('pin-pager', { source: 'mine', id: archivedPin, pinned: true, archived: true });
 await repo.reorder('pin-pager', { source: 'mine', order: [oldPinnedB, oldPinnedA] });
 for (let i = 0; i < 45; i++) {
  await chat.addMessage({ owner: 'pin-pager', role: 'user', content: `newer normal task ${i}` });
 }
 const page1 = await chat.listOwnedSessions({ owner: 'pin-pager', pagePath: '/', limit: 40, offset: 0 });
 assert.equal(page1.length, 40);
 assert.deepEqual(page1.slice(0, 2).map(s => s.id), [oldPinnedB, oldPinnedA], 'active pinned chats appear first in pin_order on page 1');
 assert.equal(page1.some(s => s.id === archivedPin), false, 'archived pinned chat must not displace active page-1 items');
 const byAlias = await chat.listOwnedSessions({ owner: 'pin-pager', pagePath: '/', query: '埃及就医', limit: 40 });
 assert.deepEqual(byAlias.map(s => s.id), [oldPinnedA]);
 const page2 = await chat.listOwnedSessions({ owner: 'pin-pager', pagePath: '/', limit: 40, offset: 40 });
 assert.equal(page2.length, 8);
 const allIds = new Set([...page1, ...page2].map(s => s.id));
 assert.equal(allIds.size, 48, 'pagination must return all sessions without duplicates or gaps');
 const archivedRows = await chat.listOwnedSessions({ owner: 'pin-pager', pagePath: '/', limit: 40, archived: '1' });
 assert.deepEqual(archivedRows.map(s => s.id), [archivedPin], 'archived view returns older archived chats beyond page 1');
 const activeRows = await chat.listOwnedSessions({ owner: 'pin-pager', pagePath: '/', limit: 40, archived: '0' });
 assert.equal(activeRows.some(s => s.id === archivedPin), false, 'active view excludes archived chats');
 const mobActive = await chat.addMessage({ owner: 'mobile-arch', role: 'user', content: 'active chat' });
 const mobArch = await chat.addMessage({ owner: 'mobile-arch', role: 'user', content: 'web archived chat' });
 await repo.save('mobile-arch', { source: 'mine', id: mobArch, archived: true });
 const mobileArchived = await chat.listArchivedSessions({ owner: 'mobile-arch', archivedOnly: '1', limit: 40 });
 assert.deepEqual(mobileArchived.items.map(s => s.id), [mobArch], 'mobile archive endpoint includes Web-archived conversations');
 assert.equal(mobileArchived.items[0].archived, true);
 assert.equal(mobActive !== mobArch, true);
 await localDb.closeDatabase();
});

test('removing a third-party conversation persists hidden and announces it so the open view can exit', async () => {
 const events = [], puts = [];
 let confirmAnswer = false;
 const window = {
  addEventListener() {},
  dispatchEvent: event => events.push(event),
  AppDialog: { confirm: async () => confirmAnswer },
  fetch: async (url, opts) => { if (opts.method === 'PUT') puts.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({ item: opts.body ? JSON.parse(opts.body) : {} }) }; }
 };
 const storage = { getItem: k => k === 'tools_user' ? 'alice' : null };
 class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
 vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../frontend/js/home/conversation-list.js'), 'utf8'), {
  window, fetch: window.fetch, localStorage: storage, sessionStorage: storage, Date, Map, WeakMap, Set, CustomEvent,
  document: { readyState: 'complete', documentElement: { dataset: {} }, addEventListener: () => {} }
 });
 const api = window.HomeConversationList;
 await new Promise(r => setImmediate(r));
 const item = { id: 'desktop:codex:t1', _sourceType: 'codex', title: '1+1' };
 const config = { source: 'mine', items: [item], id: s => s.id, title: s => s.title };
 const hidden = () => events.filter(e => e.type === 'home:conversation-hidden');
 assert.equal(await api.hide(config, item), false);
 assert.equal(puts.length, 0); assert.equal(hidden().length, 0);
 confirmAnswer = true;
 assert.equal(await api.hide(config, item), true);
 assert.deepEqual(puts.at(-1), { source: 'mine', id: 'desktop:codex:t1', hidden: true });
 assert.equal(hidden().length, 1);
 assert.equal(hidden()[0].detail.id, 'desktop:codex:t1');
 assert.equal(hidden()[0].detail.item, item);
 // 没有 onDelete 的列表（桌面 Agent / 频道自己的列表）走同一个移除流程
 await api._action({ source: 'desktop:codex', items: [item], id: s => 't2', title: s => s.title }, item, 'remove');
 assert.deepEqual(puts.at(-1), { source: 'desktop:codex', id: 't2', hidden: true });
 assert.equal(hidden().at(-1).detail.source, 'desktop:codex');
});

test('streaming conversations retain question order across sources and move on completion', () => {
 const storage={getItem:()=>null},window={addEventListener(){}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../frontend/js/home/conversation-list.js'),'utf8'),{window,localStorage:storage,sessionStorage:storage,document:{readyState:'loading',addEventListener(){}},Date,Map,WeakMap,Set,CustomEvent:class{}});
 const {activityDate}=window.HomeConversationList;
 const native={id:'native',provider:'codex',busy:true,lastUserAt:'2026-11-30T10:00:00Z'};
 const chat={id:'chat',busy:true,lastUserAt:'2026-11-30 10:01:00'};
 const fallback={id:'fallback',provider:'antigravity',busy:true,updatedAt:'2026-11-30T09:59:00Z'};
 const order=()=>[native,chat,fallback].sort((a,b)=>activityDate(b)-activityDate(a)).map(item=>item.id);
 assert.deepEqual(order(),['chat','native','fallback']);
 native.updatedAt=fallback.updatedAt='2026-11-30T10:02:00Z';
 native.lastReplyAt='2026-11-30T10:02:00Z';
 assert.deepEqual(order(),['chat','native','fallback']);
 native.busy=false;
 assert.deepEqual(order(),['native','chat','fallback']);
 fallback.busy=false;
 assert.equal(activityDate(fallback),Date.parse(fallback.updatedAt));
});
