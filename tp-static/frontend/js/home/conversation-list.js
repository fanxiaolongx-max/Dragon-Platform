// Shared grouping and menus for personal, channel and native desktop lists.
(function(){
    'use strict';
    const API='/api/ai/conversation-list',prefs=new Map(),views=new Map(),bindings=new WeakMap();
    let account='',epoch=0,menu=null,anchor=null;
    const L=(zh,en)=>(window.ToolsI18n?.getLanguage?.()||localStorage.getItem('tools_lang')||'').startsWith('en')?en:zh;
    const identity=()=>['tools_user','tools_tenant_id','tools_token'].map(k=>localStorage.getItem(k)||sessionStorage.getItem(k)||'').join('|');
    const key=(source,id)=>JSON.stringify([source,String(id)]);
    const get=(source,id)=>prefs.get(key(source,id))||{};
    const sourceOf=(config,item)=>(typeof config?.itemSource==='function'?config.itemSource(item):null)||config.source;
    const signal=source=>window.dispatchEvent(new CustomEvent('home:conversation-list-changed',{detail:{source}}));
    const stamp=value=>{if(!value)return NaN;if(typeof value==='number')return value;const s=String(value).trim();if(/^\d+$/.test(s))return Number(s);return Date.parse(/Z$|[+-]\d{2}:?\d{2}$/.test(s)?s:(s.replace(' ','T')+'Z'))};
    // Use the question while a reply streams. A source without prompt timestamps keeps its first observed time.
    const busyDates = new Map();
    function activityDate(item, busy = item.busy, localQuestionAt) {
        const raw = item._raw || item;
        const id = key(item._sourceType || raw.provider || 'mine', raw.id || item.id || item._id);
        const updated = stamp(item.updatedAt || raw.updatedAt || raw.lastActiveAt || raw.updated_at || raw.created_at) || 0;
        const question = Math.max(stamp(localQuestionAt) || 0, stamp(raw.lastUserAt) || 0);
        if (busy) {
            const date = question || busyDates.get(id) || updated;
            if (date) busyDates.set(id, date);
            return date;
        }
        busyDates.delete(id);
        const reply = stamp(raw.lastReplyAt) || 0;
        return reply && reply >= question ? reply : Math.max(question, updated);
    }
    function latest(items,config){return items.filter(item=>{const p=get(config.source,config.id(item));return !p.hidden&&!p.archived;}).map((item,index)=>({item,index})).sort((a,b)=>(stamp(config.date(b.item))||0)-(stamp(config.date(a.item))||0)||a.index-b.index)[0]?.item;}
    function healthDot(health={level:'warning',reason:'checking'}){
        const level=['ok','warning','error'].includes(health.level)?health.level:'warning';
        const labels={connected:L('连接正常','Connected'),offline:L('连接异常或未连接','Offline or unavailable'),checking:L('正在检查连接','Checking connection'),connecting:L('正在连接或重连','Connecting or reconnecting'),stale:L('连接配置待更新','Connection configuration needs updating'),delayed:L('连接延迟','Connection delayed'),degraded:L('连接可用，近期有异常','Connected with a recent issue'),readonly:L('可查看，暂不能发送','Readable, sending unavailable'),disabled:L('连接已停用','Connection disabled')};
        const label=labels[health.reason]||labels.checking;
        return `<span class="connection-status-dot" data-health="${level}" role="img" aria-label="${label}" title="${label}"></span>`;
    }
    function bucket(value,now=new Date()){
        const date=new Date(stamp(value));if(Number.isNaN(date.getTime()))return 'unknown';
        const day=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
        const age=Math.floor((day(now)-day(date))/86400000);
        return age<3?'recent':age<7?'three':age<30?'week':'month';
    }
    // 列表筛选（首页侧栏的筛选按钮）：状态 all / pinned / group（DragonTAC 讨论组）/ workspace（带工作区）；
    // 时间 all / today / 7 / 30（天）。三个来源共用，只在本次页面有效。
    const STATUSES=['all','pinned','group','workspace'],TIMES=['all','today','7','30'];
    let filter={status:'all',time:'all',source:'all'};
    function getSources(){
        return [{id:'mine',label:'Dragon Claw'},
            ...(window.HomeDesktopAgents?.enabledProviders?.()||[]),
            ...(window.HomeWelinkThreads?.channels?.()||[]).map(item=>({id:item.id,label:item.id==='weixin'?L('微信','WeChat'):(item.label||item.id)}))];
    }
    function matchesSource(item,config={}){
        const source=item?._sourceType||item?.channel||item?.provider||String(config.source||'mine').replace(/^desktop:/,'');
        return filter.source==='all'||filter.source===source;
    }
    function reconcileSources(){
        if(filter.source!=='all'&&!getSources().some(item=>item.id===filter.source))filter.source='all';
        signal('*');
    }
    for(const event of ['tools:channels-updated','home:desktop-agents-ready','home:desktop-agents-updated'])window.addEventListener(event,reconcileSources);
    const getFilter=()=>({...filter});
    function setFilter(next={}){filter={status:STATUSES.includes(next.status)?next.status:filter.status,time:TIMES.includes(next.time)?next.time:filter.time,source:next.source==='all'||getSources().some(item=>item.id===next.source)?next.source:filter.source};signal('*');}
    function passesFilter(item,pref,config){
        if(!matchesSource(item,config))return false;
        if(filter.status==='pinned'&&!pref?.pinned)return false;
        if(filter.status==='group'){
            const isGroup = Boolean(item?.discussionMode==='group'||item?.kind==='group'||item?.type==='group'||item?.isGroup||item?._raw?.discussionMode==='group'||item?._raw?.kind==='group');
            if(!isGroup)return false;
        }
        if(filter.status==='workspace'){
            const root = item?.agent?.root||item?._raw?.agent?.root||item?.cwd||item?._raw?.cwd||item?.workspaceDir||item?._raw?.workspaceDir||'';
            const isScratch = item?.scratch||item?.agent?.scratch||item?._raw?.agent?.scratch||item?._raw?.scratch||typeof root !== 'string'||!root.trim()||root.includes('dragon-claw-scratch')||/[\\/]scratch[\\/][a-f0-9]+$/i.test(root.trim());
            if (isScratch) return false;
        }
        if(filter.time==='all')return true;
        const dateVal = config?.date ? config.date(item) : (item?.updatedAt||item?.updated_at||item?.lastActiveAt||item?.created_at||item?._raw?.updatedAt||item?._raw?.lastActiveAt);
        const time=stamp(dateVal);if(Number.isNaN(time))return false;
        const start=new Date();start.setHours(0,0,0,0);
        return time>=(filter.time==='today'?start.getTime():start.getTime()-(Number(filter.time)-1)*86400000);
    }
    const labels=()=>({pinned:L('置顶','Pinned'),recent:L('最近','Recent'),three:L('3 天前','3+ days ago'),week:L('7 天前','7+ days ago'),month:L('一个月前','A month ago'),unknown:L('时间未知','Date unavailable')});
    const comparePins=(a,b)=>(Number.isInteger(a.pin_order)?a.pin_order:Number.MAX_SAFE_INTEGER)-(Number.isInteger(b.pin_order)?b.pin_order:Number.MAX_SAFE_INTEGER);
    function sections(items,config){
        const archived=views.get(config.source)==='archived',groups=new Map(),names=labels(),query=(config.query||'').toLowerCase();
        const rows=items.map((item,index)=>({item,index,pref:get(config.source,config.id(item))})).filter(({item,pref})=>!pref.hidden&&Boolean(pref.archived)===archived&&(!query||[config.title(item),pref.title].some(t=>String(t||'').toLowerCase().includes(query))));
        rows.sort((a,b)=>Number(Boolean(b.pref.pinned))-Number(Boolean(a.pref.pinned))||(a.pref.pinned&&b.pref.pinned?comparePins(a.pref,b.pref):0)||((stamp(config.date(b.item))||0)-(stamp(config.date(a.item))||0))||a.index-b.index);
        for(const row of rows.filter(({item,pref})=>passesFilter(item,pref,config))){row.title=row.pref.title||config.title(row.item);const group=row.pref.pinned?'pinned':bucket(config.date(row.item));if(!groups.has(group))groups.set(group,[]);groups.get(group).push(row);}
        return ['pinned','recent','three','week','month','unknown'].filter(g=>groups.has(g)).map(g=>({key:g,label:names[g],entries:groups.get(g)}));
    }
    async function request(method,body){
        const token=localStorage.getItem('tools_token')||sessionStorage.getItem('tools_token');
        const signal=(typeof AbortSignal!=='undefined'&&typeof AbortSignal.timeout==='function')?AbortSignal.timeout(15000):undefined;
        const response=await fetch(API,{method,credentials:'same-origin',cache:'no-store',...(signal?{signal}:{}),headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
        const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error||L('操作失败，请重试','Could not save. Please retry.'));return data;
    }
    async function load(){
        const current=identity(),version=++epoch;if(current!==account)busyDates.clear();account=current;prefs.clear();views.clear();close();
        try{const data=await request('GET');if(current!==identity()||version!==epoch)return;for(const pref of data.items||[])prefs.set(key(pref.source,pref.id),pref);signal('*');}catch{/* Keep native lists usable if preferences cannot load. */}
    }
    async function save(source,id,patch){
        const current=identity();if(current!==account)throw Error(L('账号已切换，请刷新列表','Account changed. Refresh the list.'));
        const data=await request('PUT',{source,id,...patch});if(current!==identity())return;
        prefs.set(key(source,id),data.item);signal(source);
    }
    function close(focus=false){menu?.remove();menu=null;if(anchor){anchor.classList.remove('is-menu-open');if(focus)anchor.querySelector('[data-conversation-more]')?.focus({preventScroll:true});}anchor=null;}
    const icons={share:'M11.5 2.5a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zM4.5 6.3a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zM11.5 10.1a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zM6 7.2l4-2.2M6 8.8l4 2.2',rename:'M3 11l1-4 6-6 3 3-6 6-4 1zm6-8l3 3',pin:'M6 2h4l-.5 4 2.5 3H4l2.5-3L6 2zm2 7v5',archive:'M2 2h12v3H2zm1 3v8h10V5M6 8h4',remove:'M3 4h10M6 4V2h4v2M4 4l1 10h6l1-10M7 7v4M9 7v4'};
    function icon(name){return `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${icons[name]}" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;}
    async function action(config,item,name){
        const current=identity(),source=sourceOf(config,item),id=config.id(item),pref=get(source,id),title=pref.title||config.title(item);
        if(name==='share')return config.onShare?.(item);
        if(name==='pin')return save(source,id,{pinned:!pref.pinned});
        if(name==='archive')return save(source,id,{archived:!pref.archived});
        if(name==='rename'){
            const isDesktopAgent = Boolean(item?._sourceType && ['codex','claudecode','antigravity','workbuddy'].includes(item._sourceType)) || Boolean(item?.provider) || String(source||'').startsWith('desktop:');
            if (isDesktopAgent) {
                const message = L('第三方 Agent 对话名称由原客户端管理，暂不支持重命名', 'Desktop agent conversations are managed by the original client and cannot be renamed.');
                if (window.AppDialog?.alert) await window.AppDialog.alert(message, { title: L('无法重命名', 'Cannot rename'), tone: 'info' });
                else if (typeof window.showPlatformNotice === 'function') await window.showPlatformNotice({ title: L('无法重命名', 'Cannot rename'), message, tone: 'info' });
                return;
            }
            const isChannel = Boolean(item?._sourceType && ['weixin','welink','telegram','whatsapp'].includes(item._sourceType)) || ['weixin','welink','telegram','whatsapp'].includes(source);
            if (isChannel) {
                const message = L('外部频道对话名称由原客户端管理，暂不支持重命名', 'Channel conversations are managed by the original client and cannot be renamed.');
                if (window.AppDialog?.alert) await window.AppDialog.alert(message, { title: L('无法重命名', 'Cannot rename'), tone: 'info' });
                else if (typeof window.showPlatformNotice === 'function') await window.showPlatformNotice({ title: L('无法重命名', 'Cannot rename'), message, tone: 'info' });
                return;
            }
            const value=window.AppDialog?.prompt?await window.AppDialog.prompt(L('修改在平台列表中显示的名称','Change the name shown in this platform'),{title:L('重命名','Rename'),defaultValue:title,maxLength:160}):null;
            if(current!==identity()||value===null||value===undefined||!String(value).trim())return;return save(source,id,{title:String(value).trim()});
        }
        if(config.onDelete)return config.onDelete(item);
        return hide(config,item);
    }
    // 从平台列表移除（原客户端的对话保留）；移除后广播，打开中的对话视图据此退出，不留残影
    async function hide(config,item){
        const current=identity(),source=sourceOf(config,item),id=config.id(item),title=get(source,id).title||config.title(item);
        const message=L(`从平台列表移除「${title}」？原客户端的对话和消息会保留。`,`Remove “${title}” from this platform list? The original client's conversation and messages are kept.`);
        const ok=window.AppDialog?.confirm?await window.AppDialog.confirm(message,{title:L('移除对话','Remove conversation'),confirmText:L('移除','Remove'),tone:'danger'}):false;
        if(!ok||current!==identity())return false;
        await save(source,id,{hidden:true});
        window.dispatchEvent(new CustomEvent('home:conversation-hidden',{detail:{source,id,item}}));
        return true;
    }
    function open(row,config,item,x,y){
        close();anchor=row;row.classList.add('is-menu-open');
        const pref=get(sourceOf(config,item),config.id(item));menu=document.createElement('div');menu.className='conversation-context-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label',L('对话操作','Conversation actions'));
        const actions=[...(config.canShare?.(item)?[['share',window.HomeSharedConversations?.isShared?.(config.id(item))?L('共享成员与邀请','Sharing & members'):L('共享…','Share…')]]:[]),['pin',pref.pinned?L('取消置顶','Unpin'):L('置顶','Pin')],['rename',L('重命名','Rename')],['archive',pref.archived?L('取消归档','Unarchive'):L('归档','Archive')],['remove',L('删除','Delete')]];
        menu.innerHTML=actions.map(([id,label])=>`<button type="button" role="menuitem" data-conversation-action="${id}"${id==='remove'?' class="is-danger"':''}>${icon(id)}<span>${label}</span></button>`).join('');
        menu.addEventListener('click',async event=>{const button=event.target.closest('[data-conversation-action]');if(!button)return;const operation=button.dataset.conversationAction;close();try{await action(config,item,operation);}catch(error){if(window.AppDialog?.alert)window.AppDialog.alert(error.message,{title:L('操作失败','Action failed'),tone:'error'});}});
        menu.addEventListener('keydown',event=>{const buttons=[...menu.querySelectorAll('button')],index=buttons.indexOf(document.activeElement);if(event.key==='Escape'){event.preventDefault();close(true);}else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length].focus();}else if(event.key==='Tab')close();});
        document.body.append(menu);const rect=menu.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(x,innerWidth-rect.width-8))+'px';menu.style.top=Math.max(8,Math.min(y,innerHeight-rect.height-8))+'px';menu.querySelector('button')?.focus({preventScroll:true});
    }
    function enhance(list,config){
        let binding=bindings.get(list);
        if(!binding){binding={};bindings.set(list,binding);
            const show=(event,fromButton=false)=>{const row=event.target.closest('.conversation-list-row');const current=bindings.get(list)?.config;if(!row||!current)return;const item=current.items[Number(row.dataset.conversationIndex)];if(!item)return;event.preventDefault();event.stopPropagation();const r=row.getBoundingClientRect();open(row,current,item,fromButton?r.right-20:event.clientX,fromButton?r.bottom:event.clientY);};
            bindPinDrag(list,binding);
            list.addEventListener('contextmenu',show);
            list.addEventListener('click',event=>{if(event.target.closest('[data-conversation-more]'))show(event,true);},true);
            list.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)show(event,true);});
            list.addEventListener('scroll',()=>close());
        }
        binding.config=config;
        let bar=binding.bar;if(!bar){bar=document.createElement('div');bar.className='conversation-list-toolbar';bar.setAttribute('role','group');binding.bar=bar;bar.addEventListener('click',event=>{const button=event.target.closest('[data-conversation-view]');if(!button)return;const source=bindings.get(list).config.source;views.set(source,button.dataset.conversationView);close();signal(source);});}
        list.before(bar);
        bar.hidden=true;
        const count=config.items.filter(item=>{const p=get(config.source,config.id(item));return p.archived&&!p.hidden;}).length,archived=views.get(config.source)==='archived';
        bar.innerHTML=`<button type="button" data-conversation-view="active" aria-pressed="${!archived}">${L('对话','Chats')}</button><button type="button" data-conversation-view="archived" aria-pressed="${archived}">${L('已归档','Archived')}${count?' · '+count:''}</button>`;
        for(const main of list.querySelectorAll(config.selector)){
            const index=Number(main.dataset[config.index]),item=config.items[index];if(!item)continue;
            const row=main.closest('.home-chat-owned')||main,wrapper=document.createElement('div');wrapper.className='conversation-list-row';wrapper.dataset.conversationIndex=index;
            row.before(wrapper);wrapper.append(row);const more=document.createElement('button');more.type='button';more.className='conversation-list-more';more.dataset.conversationMore='';more.textContent='···';more.title=L('对话操作','Conversation actions');more.setAttribute('aria-label',more.title);more.setAttribute('aria-haspopup','menu');wrapper.append(more);
            if(get(sourceOf(config,item),config.id(item)).pinned){wrapper.classList.add('is-pinned');const pin=document.createElement('span');pin.className='conversation-pin';pin.innerHTML=icon('pin');pin.title=L('已置顶','Pinned');wrapper.append(pin);}
        }
        renderBatch(list);
    }
    // Pointer sorting keeps every row in its layout slot; only vertical transforms move.
    // Render requests are replayed after drop so polling cannot replace a captured row.
    function bindPinDrag(list,binding){
        let drag=null;
        const reduced=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        list.addEventListener('click',event=>{
            if(Date.now()<(binding.suppressClickUntil||0)){event.preventDefault();event.stopImmediatePropagation();}
        },true);
        list.addEventListener('dragstart',event=>{if(event.target.closest('.is-pinned'))event.preventDefault();});
        list.addEventListener('pointerdown',event=>{
            if(views.get(binding.config.source)==='archived'||event.button!==0||event.isPrimary===false||event.pointerType==='touch'||binding.sorting||event.target.closest('[data-conversation-more]'))return;
            const row=event.target.closest('.conversation-list-row.is-pinned');
            const scope=row?.closest('[data-batch-scope="pinned"]');
            if(!scope||scope.hidden)return;
            const rows=[...scope.querySelectorAll(':scope > .conversation-list-row')].filter(node=>!node.hidden);
            if(rows.length<2)return;
            drag={row,scope,rows,order:[...rows],startY:event.clientY,y:event.clientY,pointerId:event.pointerId,account:identity(),active:false};
        });
        const paint=()=>{
            if(!drag?.active)return;
            const d=drag;
            if(!d.row.isConnected){finish(true);return;}
            if(d.scroll){
                const bounds=d.scroll.getBoundingClientRect(),edge=28;
                const speed=d.y<bounds.top+edge?-Math.min(10,(bounds.top+edge-d.y)/3):d.y>bounds.bottom-edge?Math.min(10,(d.y-bounds.bottom+edge)/3):0;
                if(speed)d.scroll.scrollTop+=speed;
            }
            const original=d.rects[d.rows.indexOf(d.row)];
            const delta=Math.max(d.rects[0].top-original.top,Math.min(d.rects.at(-1).top-original.top,d.y-d.startY+(d.scroll?d.scroll.scrollTop-d.scrollStart:0)));
            const center=original.top+delta+original.height/2;
            const remaining=d.order.filter(node=>node!==d.row);
            // Compare against fixed slot boundaries, independent of animated sibling positions.
            const target=d.rects.reduce((best,rect,i)=>Math.abs(center-(rect.top+rect.height/2))<Math.abs(center-(d.rects[best].top+d.rects[best].height/2))?i:best,0);
            remaining.splice(target,0,d.row);d.order=remaining;
            d.rows.forEach((node,i)=>{node.style.transform=`translateY(${node===d.row?delta:d.rects[d.order.indexOf(node)].top-d.rects[i].top}px)`;});
            d.frame=requestAnimationFrame(paint);
        };
        list.addEventListener('pointermove',event=>{
            if(!drag||event.pointerId!==drag.pointerId)return;
            drag.y=event.clientY;
            if(!drag.active&&Math.abs(event.clientY-drag.startY)>=5){
                drag.active=true;binding.sorting=true;close();
                list.setPointerCapture(event.pointerId);
                drag.rects=drag.rows.map(node=>node.getBoundingClientRect());
                drag.scroll=scroller(list);drag.scrollStart=drag.scroll?.scrollTop||0;
                drag.scope.classList.add('is-pin-sorting');drag.row.classList.add('is-pin-dragging');
                document.documentElement.classList.add('is-conversation-dragging');
                paint();
            }
            if(drag.active)event.preventDefault();
        });
        async function finish(cancel=false){
            if(!drag)return;
            const d=drag;drag=null;cancelAnimationFrame(d.frame);
            if(list.hasPointerCapture(d.pointerId))list.releasePointerCapture(d.pointerId);
            if(!d.active)return;
            binding.suppressClickUntil=Date.now()+400;
            d.row.classList.remove('is-pin-dragging');
            const finalOrder=cancel?d.rows:d.order;
            d.rows.forEach((node,i)=>{node.style.transform=`translateY(${d.rects[finalOrder.indexOf(node)].top-d.rects[i].top}px)`;});
            await new Promise(resolve=>setTimeout(resolve,reduced()?0:180));
            const current=d.account,config=binding.config;
            try{
                if(!cancel&&current===account&&current===identity()&&finalOrder.some((node,i)=>node!==d.rows[i])){
                    // Include collapsed batch rows as well, preserving their relative order.
                    const visible=new Set(d.rows);let index=0;
                    const bySource=new Map();
                    for(const node of [...d.scope.querySelectorAll(':scope > .conversation-list-row')]){
                        const targetNode=visible.has(node)?finalOrder[index++]:node;
                        const item=config.items[Number(targetNode.dataset.conversationIndex)];
                        if(!item)continue;
                        const src=sourceOf(config,item);
                        if(!bySource.has(src))bySource.set(src,[]);
                        bySource.get(src).push(String(config.id(item)));
                    }
                    for(const [src,order] of bySource){
                        const data=await request('PUT',{source:src,order});
                        if(current===identity())for(const pref of data.items||[])prefs.set(key(pref.source,pref.id),pref);
                    }
                }
            }catch(error){
                if(current===identity())window.AppDialog?.alert?.(error.message,{title:L('排序保存失败','Could not save order'),tone:'error'});
            }finally{
                d.rows.forEach(node=>node.style.removeProperty('transform'));
                d.scope.classList.remove('is-pin-sorting');document.documentElement.classList.remove('is-conversation-dragging');
                binding.sorting=false;
                const render=binding.pendingRender;binding.pendingRender=null;
                if(render)render();else signal(config.source);
            }
        }
        list.addEventListener('pointerup',event=>{if(event.pointerId===drag?.pointerId)finish();});
        list.addEventListener('pointercancel',()=>finish(true));
        list.addEventListener('lostpointercapture',()=>finish(true));
        window.addEventListener('blur',()=>finish(true));
        window.addEventListener('keydown',event=>{if(event.key==='Escape'&&drag){event.preventDefault();finish(true);}});
    }
    function renderBatch(list){
        const binding=bindings.get(list);if(!binding)return;
        const signature=identity()+'|'+filter.status+'|'+filter.time+'|'+filter.source+'|'+binding.config.source+'|'+(views.get(binding.config.source)||'active')+'|'+(binding.config.query||'');
        if(binding.batchSignature!==signature){binding.batchSignature=signature;binding.limit=6;binding.limits=new Map();}
        const filtered=filter.status!=='all'||filter.time!=='all'||views.get(binding.config.source)==='archived'||Boolean(binding.config.query)||!matchesSource({_sourceType:'mine'},binding.config);
        if(list.querySelector('[data-batch-scope]'))return renderScoped(list,binding,filtered);
        const rows=[...list.querySelectorAll('.conversation-list-row')];
        const limit=binding.config.query?rows.length:binding.limit;
        rows.forEach((row,index)=>{if(row.hidden!==(index>=limit))row.hidden=index>=limit;});
        for(const heading of list.querySelectorAll('.home-chat-group')){
            let next=heading.nextElementSibling,visible=false;
            while(next&&!next.classList.contains('home-chat-group')){if(next.classList.contains('conversation-list-row')&&!next.hidden)visible=true;next=next.nextElementSibling;}
            if(heading.hidden===visible)heading.hidden=!visible;
        }
        list.querySelector('.v2-list-expand')?.remove();
        const more=rows.length>limit,remote=binding.paging||{},fetchMore=remote.hasMore&&!filtered&&rows.length>=6;
        if(!more&&!fetchMore)return;
        const button=document.createElement('button');button.type='button';button.className='v2-list-expand';
        button.textContent=!more&&remote.loading?L('正在加载…','Loading…'):L('展开更多','Show more');button.disabled=!more&&!!remote.loading;
        button.addEventListener('click',()=>{binding.limit=Math.min(binding.limit,rows.length)+6;if(!more&&fetchMore)remote.onMore?.();renderBatch(list);});list.append(button);
    }
    // 分区「展开更多」：任务 / 空间 / 每个项目文件夹各自计数（data-batch-scope；data-batch-unit="project" 按文件夹计；data-batch-remote 的分区用完后向服务端取下一页）
    function renderScoped(list,binding,filtered=false){
        list.querySelectorAll('.v2-list-expand').forEach(node=>node.remove());
        binding.limits||=new Map();
        const remote=binding.paging||{},query=binding.config.query;
        for(const scope of list.querySelectorAll('[data-batch-scope]')){
            const key=scope.dataset.batchScope,step=Number(scope.dataset.batchStep)||6;
            const units=[...scope.querySelectorAll(scope.dataset.batchUnit==='project'?'.home-chat-project':'.conversation-list-row')].filter(unit=>unit.parentElement.closest('[data-batch-scope]')===scope);
            const limit=query?units.length:(binding.limits.get(key)||step);
            units.forEach((unit,index)=>{if(unit.hidden!==(index>=limit))unit.hidden=index>=limit;});
            const more=units.length>limit,fetchMore='batchRemote' in scope.dataset&&remote.hasMore&&!filtered&&units.length>=step;
            if(!more&&!fetchMore)continue;
            const button=document.createElement('button');button.type='button';button.className='v2-list-expand';
            button.textContent=!more&&remote.loading?L('正在加载…','Loading…'):L('展开更多','Show more');button.disabled=!more&&!!remote.loading;
            button.addEventListener('click',()=>{binding.limits.set(key,Math.min(limit,units.length)+step);if(!more&&fetchMore)remote.onMore?.();renderBatch(list);});
            scope.append(button);
        }
    }
    // 滚动懒加载：列表末尾放一个提示行，滚到离底部约 300px 时自动加载下一页（也可以点它）；没有更多时去掉
    const pagers=new WeakMap();
    function scroller(node){for(let el=node;el&&el!==document.body;el=el.parentElement){const y=getComputedStyle(el).overflowY;if((y==='auto'||y==='scroll')&&el.scrollHeight>el.clientHeight)return el;}return null;}
    function pager(list,{hasMore=false,loading=false,onMore}={}){
        {const binding=bindings.get(list);if(binding){binding.paging={hasMore,loading,onMore};renderBatch(list);}return;}

    }
    window.HomeConversationList={stamp,activityDate,sections,comparePins,deferRender:(list,render)=>{const binding=bindings.get(list);if(!binding?.sorting)return false;binding.pendingRender=render;return true;},getFilter,setFilter,getSources,matchesSource,passesFilter,enhance,bucket,get,latest,hide,healthDot,close,refresh:load,pager,reset:list=>{const binding=bindings.get(list);if(binding){binding.limit=6;binding.limits?.clear();renderBatch(list);}},
        // 分区「展开更多」计数清零：match(key) 为真的分区（如 'spaces' 及其下的 'project:…'）回到默认条数
        resetScopes:(list,match)=>{const binding=bindings.get(list);if(binding?.limits)for(const key of [...binding.limits.keys()])if(match(key))binding.limits.delete(key);},toggleArchived:source=>{views.set(source,views.get(source)==='archived'?'active':'archived');signal(source);},isArchived:source=>views.get(source)==='archived',_action:action};
    document.addEventListener('pointerdown',event=>{if(menu&&!menu.contains(event.target)&&!event.target.closest('[data-conversation-more]'))close();},true);
    window.addEventListener('scroll',()=>close(),true);
    window.addEventListener('resize',()=>close());window.addEventListener('blur',()=>close());
    window.addEventListener('tools:authchange',()=>{if(identity()!==account)load();});
    window.addEventListener('storage',event=>{if(!event.key||['tools_user','tools_tenant_id','tools_token'].includes(event.key)){if(identity()!==account)load();}});
    window.addEventListener('tools:languagechange',()=>{close();signal('*');});
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',load,{once:true});else load();
})();
