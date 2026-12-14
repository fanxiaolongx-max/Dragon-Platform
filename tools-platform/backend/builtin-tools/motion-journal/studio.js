'use strict';
(async function studioHost(bundle) {
    const get = id => document.getElementById(id);
    const loading=get('studioLoading');
    const frame = get('engine'), msg = get('msg'), retry = get('retry'), download = get('download');
    const english = bundle ? bundle.english : /^en/.test(localStorage.getItem('tools_lang') || '');
    const tr = (zh, en) => english ? en : zh;
    if(loading)loading.textContent=tr('正在准备课表与动作库…','Preparing your schedule and exercise library…');
    const encode = value => JSON.stringify(value).replace(/</g, '\\u003c');
    const params = new URLSearchParams(location.search);
    const tabs = ['schedule','planner','analytics','library','tools','recovery'];
    const start = {offline:Boolean(bundle),tab: tabs.includes(params.get('tab')) ? params.get('tab') : 'schedule', exercise: params.get('exercise')};
    const soundModes = ['timer','all','mute'];
    const soundKey = 'motion-journal.sound';
    try { start.sound = localStorage.getItem(soundKey); } catch {}
    if (!soundModes.includes(start.sound)) start.sound = 'timer';
    let template, revision, scope, values, sequence = 0, saved = 0, writing = false, conflict = false;
    let offlineKey, resetRequested = false, ready = false;
    get('back').textContent = tr('‹ 手记','‹ Journal');
    get('back').hidden = Boolean(bundle);
    document.title = get('title').textContent = tr('训练工作台','Training studio');
    download.textContent = tr('离线包 ↓','Offline HTML ↓');
    retry.textContent = tr('重试','Retry');
    async function checked(response) {
        if (!response.ok) throw Object.assign(new Error('Request failed'), {status:response.status});
        return response;
    }
    const fetchAsset=(name,format='text')=>fetch(name,{signal:AbortSignal.timeout(30000)}).then(checked).then(response=>response[format]());
    let atlasRequest;
    function getAtlas(){
        if(!atlasRequest)atlasRequest=fetchAsset('studio-atlas.txt').catch(error=>{atlasRequest=null;throw error;});
        return atlasRequest;
    }
    // Runs in an opaque-origin frame. Only the parent holds the device session.
    function frameStore(initial) {
        const data = { ...initial };
        const changed = (key, value) => parent.postMessage({type:'motion-edit',key,value}, '*');
        return {
            getItem: key => data[key] ?? null,
            setItem(key, value) {
                value=String(value);
                if (data[key] !== value) { data[key]=value; changed(key,value); }
            },
            removeItem(key) { if (Object.hasOwn(data,key)) { delete data[key]; changed(key,null); } }
        };
    }
    function confirmChange(text) {
        return new Promise(resolve => {
            const dialog=document.createElement('dialog'), form=document.createElement('form'), label=document.createElement('p');
            dialog.className='motion-confirm'; form.method='dialog'; label.textContent=text; form.append(label);
            const english=document.documentElement.lang.startsWith('en');
            for(const [value,caption] of [['cancel',english?'Cancel':'取消'],['confirm',english?'Confirm':'确认']]){
                const b=document.createElement('button'); b.className='btn'; b.value=value; b.textContent=caption; form.append(b);
            }
            dialog.append(form);document.body.append(dialog);
            dialog.onclose=()=>{resolve(dialog.returnValue==='confirm');dialog.remove();};dialog.showModal();
        });
    }
    async function showTransferLink(payload) {
        const box=document.createElement('dialog'), label=document.createElement('p'), action=document.createElement('button'), close=document.createElement('button');
        label.textContent=tr('生成一次性链接，接收方可领取当前计划、PR 和训练日志。链接十分钟内有效。','Create a single-use link for this plan, profile and training history. It expires in ten minutes.');
        action.textContent=tr('生成链接','Create link');close.textContent=tr('关闭','Close');close.onclick=()=>box.close();
        box.append(label,action,close);document.body.append(box);box.onclose=()=>box.remove();box.showModal();
        action.onclick=async()=>{
            action.disabled=true;
            try{
                const r=await checked(await fetch('/api/motion-journal/transfers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scope,payload})}));
                const link=new URL(location.href);link.search='?standalone=1';link.hash='receive='+ (await r.json()).token;
                const field=document.createElement('input');field.value=link.href;field.readOnly=true;field.setAttribute('aria-label',tr('一次性链接','One-time link'));label.after(field);
                label.textContent=tr('将此链接发到接收设备，打开后勾选要合并的内容。','Open this link on the receiving device and select what to merge.');
                action.textContent=tr('复制链接','Copy link');action.onclick=async()=>{field.select();try{await navigator.clipboard.writeText(field.value);}catch{document.execCommand('copy');}};
            } catch{label.textContent=tr('生成失败，请重试。','Could not create link. Retry.');}
            action.disabled=false;
        };
    }
    const send=get('send');
    send.textContent=tr('互传','Transfer');
    let awaitingTransfer=false;
    send.onclick=()=>{awaitingTransfer=true;frame.contentWindow.postMessage({type:'motion-export-request'},'*');};
    async function acceptTransfer() {
        const token=new URLSearchParams(location.hash.slice(1)).get('receive');
        if(!token || bundle) return;
        try {
            const response=await checked(await fetch('/api/motion-journal/receive',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})}));
            frame.contentWindow.postMessage({type:'motion-import',payload:await response.json()},'*');
            history.replaceState(null,'',location.pathname+location.search);
        } catch {msg.textContent=tr('领取失败，链接已过期、已领取或网络不可用。','Transfer unavailable. Check the connection or request a new link.');}
    }
    function launch() {
        document.documentElement.classList.toggle('premium-member',start.tier==='premium');
        ready=false;
        const boot='<script>('+installMotionViewport.toString()+')();const studioStorage=('+frameStore.toString()+')('+encode(values)+');const studioStart='+encode(start)+';const studioConfirm='+confirmChange.toString()+';<\/script>';
        frame.srcdoc=template.replace('<!--MOTION_BOOT-->',()=>boot);
    }
    async function persist() {
        if (writing || conflict || saved===sequence) return;
        writing=true; retry.hidden=true;
        const version=sequence;
        try {
            if(bundle) localStorage.setItem(offlineKey, JSON.stringify(values));
            else {
                const response=await checked(await fetch('/api/motion-journal/studio',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({scope,revision,values})}));
                revision=(await response.json()).revision;
            }
            saved=version;
            msg.textContent=tr('已保存','Saved');
        } catch(error) {
            conflict=error.status===409;
            msg.textContent=conflict ? tr('另一页面已更新。可下载当前离线包，再重新打开。','Newer version available. Export your edits and reopen.') : tr('未保存。可重试或下载离线包。','Unsaved. Retry or download a copy.');
            retry.hidden=conflict;
            return;
        } finally { writing=false; }
        if(saved<sequence) void persist();
        else if(resetRequested){resetRequested=false;launch();}
    }
    const recoveryWeeks=new Map();
    async function sendRecoveryWeek(start,end){
        const date=/^\d{4}-\d{2}-\d{2}$/;
        if(!date.test(start)||!date.test(end)||Date.parse(end)-Date.parse(start)!==6*86400000)return;
        if(!recoveryWeeks.has(start)){
            const request=fetch('/api/motion-journal?'+new URLSearchParams({start,end}),{cache:'no-store'})
                .then(checked).then(response=>response.json()).then(rows=>Object.fromEntries(rows.map(({day,entry})=>[
                    day,{sleep:entry.sleep,fatigue:entry.fatigue,fingerSoreness:entry.fingerSoreness}
                ]))).catch(()=>{recoveryWeeks.delete(start);return null;});
            recoveryWeeks.set(start,request);
        }
        const days=await recoveryWeeks.get(start);
        frame.contentWindow.postMessage({type:'motion-week-result',start,days},'*');
    }
    window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
    window.addEventListener('message',event=>{
        if(event.source!==frame.contentWindow || event.origin!=='null') return;
        const data=event.data;
        if(data?.type==='motion-sound' && soundModes.includes(data.mode)){
            start.sound = data.mode;
            try { localStorage.setItem(soundKey, data.mode); } catch {}
            return;
        }
        if(data?.type==='motion-atlas-request' && !bundle){
            const target=frame.contentWindow;
            void getAtlas().then(atlas=>target.postMessage({type:'motion-atlas',atlas},'*'))
                .catch(()=>target.postMessage({type:'motion-atlas',atlas:null},'*'));
            return;
        }
        if(data?.type==='motion-membership' && !bundle){location.assign('index.html?standalone=1&membership=1');return;}
        if(data?.type==='motion-week' && !bundle){void sendRecoveryWeek(data.start,data.end);return;}
        if(data?.type==='motion-recovery' && !bundle){ location.assign('index.html?standalone=1&view=recovery');return; }
        if(data?.type==='motion-export' && awaitingTransfer && !bundle){
            awaitingTransfer=false;void showTransferLink(data.payload);return;
        }
        if(data?.type==='motion-ready'){if(loading)loading.hidden=true;ready=true;send.hidden=!!bundle;void acceptTransfer();download.disabled=false;if(saved===sequence)msg.textContent='';return;}
        if(data?.type==='motion-error'){if(loading)loading.hidden=true;msg.textContent=tr('工作台加载失败','Studio could not start');retry.hidden=false;return;}
        if(data?.type==='motion-reset'){
            values=bundle ? {...bundle.values} : {apex_lang:english?'en':'zh'};
            sequence++;resetRequested=true;void persist();return;
        }
        if(data?.type!=='motion-edit' || !/^apex_[a-z0-9_]{1,50}$/.test(data.key) || !(typeof data.value==='string'||data.value===null)) return;
        if(data.value===null) delete values[data.key]; else values[data.key]=data.value;
        sequence++;
        if(!conflict){msg.textContent=tr('保存中…','Saving…');void persist();}
    });
    window.addEventListener('beforeunload',event=>{if(saved!==sequence){event.preventDefault();event.returnValue='';}});
    window.addEventListener('online',()=>void persist());
    retry.onclick=()=>{if(!ready)location.reload();else void persist();};
    download.onclick=async()=>{
        download.disabled=true;
        let offlineTemplate=template;
        try{
            if(!bundle){
                msg.textContent=tr('正在准备离线包…','Preparing offline bundle…');
                const [atlas,media]=await Promise.all([getAtlas(),fetchAsset('studio-offline-media.json','json')]);
                const embedded='<script>window.__APEX_GLB_B64__='+encode(atlas)+';Object.assign(window.__APEX_STANDALONE__.media,'+encode(media)+');<\/script>';
                offlineTemplate=template.replace('<!--MOTION_OFFLINE_MEDIA-->',()=>embedded);
            }
        }catch{
            msg.textContent=tr('离线包下载失败，请重试。','Could not download offline bundle. Try again.');
            return;
        }finally{download.disabled=false;}
        if(saved===sequence)msg.textContent='';
        const state={template:offlineTemplate,values,english,tier:start.tier,id:globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2)};
        const header=document.querySelector('header').cloneNode(true);
        header.querySelector('#msg').textContent=''; header.querySelector('#retry').hidden=true;
        const css=document.querySelector('style[data-studio-style]').textContent;
        const html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"><title>Motion Journal</title><style>'+css+'</style></head><body>'+header.outerHTML+'<iframe id="engine" sandbox="allow-scripts allow-downloads" title="Training studio"></iframe><script>'+installMotionViewport.toString()+';installMotionViewport();('+studioHost.toString()+')('+encode(state)+');<\/script></body></html>';
        const documentText=html.replace('<style>', '<style data-studio-style>');
        const url=URL.createObjectURL(new Blob([documentText],{type:'text/html;charset=utf-8'}));
        const a=document.createElement('a');a.href=url;a.download='Motion-Journal-'+new Date().toISOString().slice(0,10)+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
    };
    try {
        msg.textContent=tr('加载训练工作台…','Opening studio…');
        if(bundle){
            start.tier=bundle.tier || "basic";template=bundle.template;offlineKey='motion-studio-file-'+bundle.id;
            let stored;try{stored=localStorage.getItem(offlineKey);}catch{}
            values=stored?JSON.parse(stored):bundle.values;
        }else{
            const [source, engine, controls, css, inputs, focus, response]=await Promise.all([
                fetchAsset('apex-v7.txt'),fetchAsset('apex-engine.js'),fetchAsset('input-controls.js'),fetchAsset('input-controls.css'),fetchAsset('studio-inputs.js'),fetchAsset('focus-plan.js'),
                fetch('/api/motion-journal/studio',{cache:'no-store',signal:AbortSignal.timeout(30000)}).then(checked)
            ]);
            const state=await response.json();start.tier=state.tier;template=source.replace('<!--MOTION_ENGINE-->',()=>'<style>'+css+'</style><script>'+controls+'\n'+inputs+'\n'+focus+'\n'+engine+'<\/script>');
            if(!template.includes('<!--MOTION_BOOT-->') || !template.includes('<!--MOTION_OFFLINE_MEDIA-->')) throw Error('Missing engine');
            revision=state.revision;scope=state.scope;values=state.values;
            if(!values.apex_lang) values.apex_lang=english?'en':'zh';
        }
        launch();
    }catch{if(loading)loading.hidden=true;msg.textContent=tr('无法打开工作台，请重试。','Unable to open studio. Retry.');retry.hidden=false;}
})(null);
