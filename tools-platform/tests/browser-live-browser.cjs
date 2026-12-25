// node_modules/.bin/electron tests/browser-live-browser.cjs
// 网页侧栏 → 真实接口 → 本机无头 Chrome 的完整链路：第一下拖动、光标、悬停、滚动，以及实时通道不可用时退回旧方式。
const { app, BrowserWindow }=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),express=require('express');
const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'browser-live-'));
process.env.TOOLS_DATA_DIR=path.join(temp,'data');process.env.TOOLS_REPORT_DATA_DIR=path.join(temp,'reports');
app.setPath('userData',path.join(temp,'profile'));app.disableHardwareAcceleration();app.on('window-all-closed',()=>{});
const browser=require('../backend/models/agent-browser'),live=require('../backend/models/agent-browser-live'),{runWithTenant}=require('../backend/models/tenant-context');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){for(let i=0;i<150;i++){if(await fn())return;await wait(40);}throw Error('Timed out '+fn);}
const timeout=setTimeout(()=>{console.error('Timeout');browser.shutdownAll();app.exit(1);},55000);
const SITE=`<!doctype html><title>Slider</title><style>body{margin:0;height:4000px;user-select:none}#track{position:absolute;left:100px;top:100px;width:600px;height:80px;background:#ddd}
#knob{position:absolute;left:0;width:80px;height:80px;background:#48f;cursor:grab}#link{position:absolute;left:100px;top:300px;width:300px;height:60px}#link:hover{background:rgb(1,2,3)}</style>
<div id=track><div id=knob></div></div><a id=link href="#a" title="Tip">Link</a><script>let from=null;window.trail=[];knob.onmousedown=e=>{from=e.clientX;e.preventDefault()};
onmousemove=e=>{if(from!==null){knob.style.left=Math.max(0,Math.min(520,e.clientX-from))+'px';trail.push(e.clientX)}};onmouseup=()=>{from=null}</script>`;
app.whenReady().then(async()=>{
 const site=http.createServer((_req,res)=>{res.setHeader('Content-Type','text/html');res.end(SITE);});await new Promise(resolve=>site.listen(0,'127.0.0.1',resolve));
 const web=express();let blockLive=false;web.use(express.json());
 web.use((req,_res,next)=>{req.user={username:'e2e',role:'admin'};runWithTenant('default',next);});
 web.get('/',(_req,res)=>{const html=fs.readFileSync(path.join(root,'frontend/index.html'),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'').replace('<html ','<html data-ui="v2" data-theme="light" ');
  res.send(html.replace('</body>','<script>document.body.classList.add("home-mode-chat");</script><script src="/js/shared/sidebar-resize.js"></script><script src="/js/home/workspace-panel.js"></script><script src="/js/home/browser-sidebar.js"></script></body>'));});
 web.post('/api/agent-workspace/browser/live-ticket',(_req,res,next)=>blockLive?res.sendStatus(404):next());
 web.use('/api/agent-workspace',require('../backend/routes/agent-workspace'));web.use(express.static(path.join(root,'frontend')));
 const server=http.createServer(web);server.on('upgrade',(req,socket,head)=>{if(!live.handleUpgrade(req,socket,head))socket.destroy();});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const owner='default::e2e';await browser.control(owner,{action:'open',url:`http://127.0.0.1:${site.address().port}/`}).then(r=>browser.control(owner,{action:'release',token:r.token}));
 const state=browser._internal.owners.get(owner),page=state.tabs.get(state.active);
 const host=new BrowserWindow({show:false,width:1440,height:950,webPreferences:{contextIsolation:true,backgroundThrottling:false}});
 host.webContents.on('console-message',(_event,level,message)=>{if(level>=3)console.error('Renderer:',message);});
 const evaluate=code=>host.webContents.executeJavaScript(code,true);
 const IMG='document.querySelector(".dc-browser-agent-view img")';
 async function start(){
  await host.loadURL(`http://127.0.0.1:${server.address().port}`);await until(()=>evaluate('!!window.DragonBrowserSidebar'));
  await evaluate('DragonBrowserSidebar.open();void 0');await until(()=>evaluate(`!${IMG}.hidden&&${IMG}.naturalWidth>0`));
  await evaluate(`window.frames_=0;new MutationObserver(()=>frames_++).observe(${IMG},{attributes:true,attributeFilter:['src']});void 0`);await wait(700);
 }
 const point=async(x,y)=>{const v=await page.evaluate('({width:innerWidth,height:innerHeight})'),r=await evaluate(`(()=>{const r=${IMG}.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()`);return{x:Math.round(r.x+x/v.width*r.width),y:Math.round(r.y+y/v.height*r.height)};};
 const mouse=(type,p,extra={})=>host.webContents.sendInputEvent({type,...p,...extra});
 async function drag(){
  await page.evaluate('knob.style.left="0px";trail=[];void 0');await wait(300);
  const a=await point(140,140),b=await point(540,140),before=await evaluate('frames_'),lags=[];
  mouse('mouseDown',a,{button:'left',clickCount:1});
  for(let i=1;i<=50;i++){mouse('mouseMove',{x:Math.round(a.x+(b.x-a.x)*i/50),y:a.y},{modifiers:['leftButtonDown']});await wait(20);
   if(i%10===0)lags.push(Math.round(100+0+400*i/50-(parseInt(await page.evaluate('knob.style.left'))+100)));}
  mouse('mouseUp',b,{button:'left',clickCount:1});
  await until(()=>page.evaluate('from===null&&trail.length>0'));
  return {frames:await evaluate('frames_')-before,steps:await page.evaluate('trail.length'),left:parseInt(await page.evaluate('knob.style.left')),behind:lags};
 }
 await start();await until(()=>evaluate('document.querySelector("#dcBrowserPanel").classList.contains("is-live")'));
 const fast=await drag();console.log('live    ',JSON.stringify(fast));
 assert.ok(Math.abs(fast.left-400)<=6,'the very first drag moves the slider to where the hand stops: '+fast.left);assert.ok(fast.steps>=15&&fast.frames>=12);
 await until(()=>!state.manual);
 mouse('mouseMove',await point(200,330));await until(()=>evaluate(`${IMG}.style.cursor==='pointer'&&${IMG}.title==='Tip'`));
 assert.equal(await page.evaluate('getComputedStyle(link).backgroundColor'),'rgb(1, 2, 3)');assert.equal(state.manual,null,'looking around does not take control');
 mouse('mouseMove',await point(140+400,140));await until(()=>evaluate(`${IMG}.style.cursor==='grab'`));
 mouse('mouseMove',await point(900,600));await until(()=>evaluate(`${IMG}.style.cursor==='default'`));
 const w=await point(400,400);for(let i=0;i<5;i++){mouse('mouseWheel',w,{deltaX:0,deltaY:-120});await wait(30);}
 await until(()=>page.evaluate('scrollY>=300'));await until(()=>state.manual);
 await page.evaluate('scrollTo(0,0)');await until(()=>!state.manual);
 const l=await point(200,330);mouse('mouseDown',l,{button:'left',clickCount:1});mouse('mouseUp',l,{button:'left',clickCount:1});await until(()=>page.evaluate('location.hash==="#a"'));
 await page.evaluate('scrollTo(0,0)');await until(()=>!state.manual);
 blockLive=true;await start();assert.equal(await evaluate('document.querySelector("#dcBrowserPanel").classList.contains("is-live")'),false);
 const slow=await drag();console.log('fallback',JSON.stringify(slow));assert.ok(Math.abs(slow.left-400)<=6,'fallback dragging still works');
 console.log('PASS live browser sidebar');clearTimeout(timeout);host.destroy();browser.shutdownAll();server.closeAllConnections();server.close();site.closeAllConnections();site.close();await wait(500);try{fs.rmSync(temp,{recursive:true,force:true});}catch(_){}app.exit(0);
}).catch(error=>{console.error(error);browser.shutdownAll();app.exit(1);});
