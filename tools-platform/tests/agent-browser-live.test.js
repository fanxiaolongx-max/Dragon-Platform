// 实时通道：票据鉴权、画面推送、光标与悬停、输入。用本机 Chrome 和本地测试页。
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'agent-browser-live-'));
process.env.TOOLS_DATA_DIR=path.join(sandbox,'data');process.env.TOOLS_REPORT_DATA_DIR=path.join(sandbox,'reports');
const browser=require('../backend/models/agent-browser'),live=require('../backend/models/agent-browser-live');
const {runWithTenant}=require('../backend/models/tenant-context');
const express=require('../backend/node_modules/express'),WebSocket=require('ws');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let site,app,siteUrl,appUrl;
const PAGE=port=>`<!doctype html><style>body{margin:0;height:3000px}div,a,p,iframe{position:absolute;left:0;width:200px;height:40px;margin:0;border:0}
#link:hover{background:rgb(1,2,3)}</style><a id=link href="#x" title="Go there" style="top:0">Link</a><p id=text style="top:50px">Some readable words</p>
<div id=grab style="top:100px;cursor:grab"></div><div id=custom style="top:150px;cursor:url(x.png),move"></div><div id=hidden style="top:200px;cursor:none"></div>
<iframe src="http://localhost:${port}/frame" style="top:250px"></iframe><div id=mover style="top:400px;width:30px;background:red"></div>
<input id=range type=range min=0 max=100 value=0 style="position:absolute;top:500px;width:300px">`;
test.before(async()=>{
 site=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(req.url==='/frame'?'<body style="margin:0"><button style="cursor:pointer;width:200px;height:40px">In frame</button>':PAGE(site.address().port));});
 await new Promise(resolve=>site.listen(0,resolve));siteUrl=`http://127.0.0.1:${site.address().port}/`;
 const web=express();web.use(express.json());
 web.use((req,_res,next)=>{if(req.headers['x-user'])req.user={username:req.headers['x-user'],role:req.headers['x-role']||'admin'};runWithTenant('default',next);});
 web.use('/api/agent-workspace',require('../backend/routes/agent-workspace'));
 app=http.createServer(web);app.on('upgrade',(req,socket,head)=>{if(!live.handleUpgrade(req,socket,head))socket.destroy();});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));appUrl=`http://127.0.0.1:${app.address().port}`;
});
test.after(async()=>{browser.shutdownAll();app?.closeAllConnections?.();app?.close();site?.closeAllConnections?.();site?.close();await wait(500);try{fs.rmSync(sandbox,{recursive:true,force:true});}catch(_){}});
const ticket=async(headers={'x-user':'live'})=>fetch(appUrl+'/api/agent-workspace/browser/live-ticket',{method:'POST',headers});
function connect(value,options){
 const ws=new WebSocket(appUrl.replace('http','ws')+live.PATH,options),link={ws,frames:[],views:[],cursors:[],calls:new Map(),seq:0,ready:false,code:null,ack:true};
 ws.on('open',()=>ws.send(JSON.stringify({t:'auth',ticket:value})));ws.on('close',code=>{link.code=code;});ws.on('error',()=>{link.code||=-1;});
 ws.on('message',(raw,binary)=>{
  if(binary){const size=raw.readUInt32BE(0);link.frames.push({...JSON.parse(raw.subarray(4,4+size)),jpeg:raw.subarray(4+size),at:Date.now()});if(link.ack)ws.send('{"t":"a"}');return;}
  const m=JSON.parse(raw);if(m.t==='ready')link.ready=true;if(m.t==='view')link.views.push(m);if(m.t==='cursor')link.cursors.push(m);
  if(m.t==='r'){const c=link.calls.get(m.id);m.ok?c.resolve(m.result):c.reject(Object.assign(Error(m.error),{code:m.code}));}
 });
 link.call=(action,args={})=>new Promise((resolve,reject)=>{const id=++link.seq;link.calls.set(id,{resolve,reject});ws.send(JSON.stringify({t:'c',id,action,...args}));});
 link.hover=async(x,y,token)=>{const f=link.views.at(-1),n=link.cursors.length;ws.send(JSON.stringify({t:'h',x:x/f.viewport.width,y:y/f.viewport.height,frameId:f.frameId,token}));for(let i=0;i<50&&link.cursors.length===n;i++)await wait(20);return link.cursors.at(-1);};
 return link;
}
const until=async fn=>{for(let i=0;i<150;i++){if(await fn())return;await wait(20);}throw Error('Timed out '+fn);};

test('live tickets need an admin, work once, and other sites cannot connect',async()=>{
 assert.equal((await ticket({})).status,401);assert.equal((await ticket({'x-user':'a','x-role':'viewer'})).status,403);
 const forged=connect('nope');await until(()=>forged.code);assert.equal(forged.code,4401);assert.equal(forged.ready,false);
 const foreign=connect('nope',{origin:'https://evil.example'});await until(()=>foreign.code);assert.equal(foreign.code,1006,'the handshake is refused');assert.equal(foreign.ready,false);
 const {ticket:once}=await(await ticket()).json(),first=connect(once);await until(()=>first.ready&&first.code);
 assert.equal(first.views[0].available,false,'connecting never starts a browser');
 const again=connect(once);await until(()=>again.code);assert.equal(again.code,4401);
});

test('frames are pushed on change; cursor, hover, drag and stale input behave like a real page',{skip:!browser.findChrome()},async()=>{
 const owner='default::live',opened=await browser.control(owner,{action:'open',url:siteUrl}),token=opened.token,state=browser._internal.owners.get(owner),page=state.tabs.get(state.active);
 const link=connect((await(await ticket()).json()).ticket);
 await until(()=>link.frames.length&&link.views.length);assert.equal(link.views[0].image,undefined);
 assert.deepEqual([...link.frames[0].jpeg.subarray(0,2)],[0xff,0xd8]);
 await wait(500);const still=link.frames.length;await wait(700);assert.ok(link.frames.length-still<=1,'a still page sends no images');
 await page.evaluate(`(()=>{let i=0;window.go=true;const f=()=>{mover.style.left=(i=(i+5)%600)+'px';go&&requestAnimationFrame(f)};f()})()`);
 let n=link.frames.length;await wait(1500);const fps=(link.frames.length-n)/1.5;console.log('push fps',fps.toFixed(1));assert.ok(fps>=15,'moving page is smooth: '+fps);
 link.ack=false;await wait(400);n=link.frames.length;await wait(500);assert.ok(link.frames.length-n<=1,'a slow viewer is not flooded');
 await page.evaluate('go=false;void 0');link.ack=true;for(let i=0;i<live.LIMITS.window;i++)link.ws.send('{"t":"a"}');await wait(300);
 const cursors={};for(const [name,y] of [['link',20],['text',60],['grab',120],['custom',170],['blank',220],['frame',270]]){const c=await link.hover(name==='text'?20:10,y,token);cursors[name]=c.cursor;if(name==='link'){assert.equal(c.title,'Go there');assert.equal(await page.evaluate('getComputedStyle(link).backgroundColor'),'rgb(1, 2, 3)','the page shows its hover style');}}
 assert.deepEqual(cursors,{link:'pointer',text:'text',grab:'grab',custom:'move',blank:'default',frame:'pointer'});
 const size=link.views.at(-1).viewport,at=(x,y)=>({x:x/size.width,y:y/size.height}),pointerId='live-drag',frameId=link.views.at(-1).frameId;
 const calls=[link.call('pointer',{phase:'down',pointerId,token,frameId,...at(8,512)})];
 for(let i=1;i<=10;i++)calls.push(link.call('pointer',{phase:'move',pointerId,token,...at(8+i*28,512)}));
 calls.push(link.call('pointer',{phase:'up',pointerId,token,...at(290,512)}));const t=Date.now();await Promise.all(calls);console.log('12 queued drag steps ms',Date.now()-t);
 assert.ok(Number(await page.evaluate('range.value'))>85,'steps sent without waiting arrive in order');
 await assert.rejects(link.call('click',{token,frameId,...at(5,5)}),e=>e.code==='BROWSER_VIEW_STALE');
 await assert.rejects(link.call('click',{token:'wrong',frameId,...at(5,5)}),e=>e.code==='BROWSER_CONTROL_REQUIRED');
 await wait(100);await link.call('scroll',{token,frameId:link.views.at(-1).frameId,...at(300,300),deltaY:400});await until(async()=>await page.evaluate('scrollY')>300);
 await link.call('release',{token});state.aiAt=Date.now();assert.equal(await browser.hover(owner,{x:.1,y:.1,frameId:link.views.at(-1).frameId}),null,'the mouse stays still right after an AI step');
 link.ws.close();await until(()=>link.code);
});
