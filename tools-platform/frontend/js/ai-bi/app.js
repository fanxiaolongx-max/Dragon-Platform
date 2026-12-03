/* AI BI: talk to get a board (canvas size and cells), then drag, resize, mark and tune without AI.
   Each cell is an AI report cell — prompt → recipe (compute + template view) → output — placed on a free canvas.
   The AI only plans the board and compiles changed cells; moving, resizing and display settings rerun locally. */
(function(){
    'use strict';
    const B=window.AiBiModel,T=window.AiReportTemplates;
    const $=selector=>document.querySelector(selector);
    const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
    const lang=()=>window.ToolsI18n?.getLanguage?.()==='en-US'?'en':'zh';
    const t=(zh,en)=>lang()==='en'?en:zh;
    const BOARD='bi-board';
    const previousMonth=()=>{const date=new Date();date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()-1);return date.toISOString().slice(0,7);};
    const state={board:null,boards:[],selected:null,busy:new Map(),turn:null,generation:new AbortController(),saved:'',undo:[],redo:[],zoom:'fit',focus:null,presenting:false,advanced:false};
    const dataCache=new Map();
    const fresh=new Set(); // cells whose content just landed: they fade in once
    const canvasNode=$('#biCanvas'),scaler=$('#biScaler'),stage=$('#biStage'),side=$('#biSide');

    // ── State helpers ─────────────────────────────────────────────────────────────────────────────────────────
    const snapshot=()=>JSON.stringify(state.board);
    const dirty=()=>!!state.board&&snapshot()!==state.saved;
    function checkpoint(){state.undo.push(snapshot());if(state.undo.length>50)state.undo.shift();state.redo=[];}
    function undo(){const previous=state.undo.pop();if(!previous)return status(t('没有可撤销的操作','Nothing to undo'));state.redo.push(snapshot());resetGeneration();state.board=JSON.parse(previous);marker?.load?.(state.board.marks||[],{silent:true});render();status(t('已撤销','Undone'));}
    function redo(){const next=state.redo.pop();if(!next)return status(t('没有可重做的操作','Nothing to redo'));state.undo.push(snapshot());resetGeneration();state.board=JSON.parse(next);marker?.load?.(state.board.marks||[],{silent:true});render();status(t('已重做','Redone'));}
    const item=id=>state.board?.items.find(entry=>entry.id===id)||null;
    let statusTimer=0;
    function status(message){const node=$('#biStatus');node.textContent=message||(dirty()?t('未保存','Unsaved'):'');node.classList.toggle('is-dirty',!message&&dirty());$('[data-bi=save]').disabled=!dirty();clearTimeout(statusTimer);if(message)statusTimer=setTimeout(()=>status(''),3200);}
    const month=()=>state.board?.month||previousMonth();
    const palette=()=>window.AiReportWidgets.paletteOf({palette:state.board?.palette||[]});
    const viewOf=entry=>entry?.recipe?T.viewFromRender(entry.recipe.render):null;

    // ── Running a cell: data (cached per month and sources) → sandbox; template views are fitted to the cell size ──
    async function inputFor(entry,recipe,reportMonth,signal){
        const key=JSON.stringify([reportMonth,recipe.sources]);
        if(!dataCache.has(key)){
            const pending=window.AiReportTrace.post(entry.id,t('读取数据','Read data'),'/api/ai-report/run-data',{month:reportMonth,recipe},{signal}).catch(error=>{if(dataCache.get(key)===pending)dataCache.delete(key);throw error;});
            dataCache.set(key,pending);
        }
        const data=await dataCache.get(key);
        signal.throwIfAborted();
        return {...JSON.parse(JSON.stringify(data.input||{})),$month:reportMonth};
    }
    async function runItem(entry,signal,recipe=entry.recipe){
        const reportMonth=month(),view=T.viewFromRender(recipe.render),zoom=B.scaleOf(entry,state.board.canvas),render=view?T.renderSource(B.fitView(view,{w:entry.w/zoom,h:entry.h/zoom},T)):recipe.render;
        const input=await inputFor(entry,recipe,reportMonth,signal);
        const {html,widgets}=await window.AiReportSandbox.run({compute:recipe.compute,render,input,summary:false},{signal}).catch(error=>{signal.throwIfAborted();const hint=T.dataHint(input);throw new Error(hint?`${error.message}\n${hint}`:error.message);});
        signal.throwIfAborted();
        entry.output={html:window.AiReportSanitize.clean(html),widgets:window.AiReportWidgets.cleanSpecs(widgets),month:reportMonth,error:'',generatedAt:new Date().toISOString()};
        fresh.add(entry.id);
    }
    // Compiling asks the AI for a recipe (template first); a failed run goes back once with the error.
    async function compileItem(entry,signal){
        // A rebuild after a failed run starts from that error, so the AI fixes it instead of repeating it.
        const isFallback=r=>r?.summary?.en==='AI Report Cell';
        let error=entry.recipe&&entry.prompt===entry.recipePrompt?entry.output?.error||'':'';
        let recipe=entry.recipe;
        for(let attempt=0;attempt<3;attempt++){
            signal.throwIfAborted();
            const zoom=B.scaleOf(entry,state.board.canvas);
            const prompt=`${entry.prompt}\n【尺寸约束】格子宽 ${Math.round(entry.w/zoom)}px、高 ${Math.round(entry.h/zoom)}px，全部内容必须在这个范围内完整显示，不出现滚动条。`;
            const ref=isFallback(recipe)?null:recipe;
            const reply=await window.AiReportTrace.post(entry.id,t('生成格子','Build cell'),'/api/ai-report/cell/compile',{month:month(),interactive:false,prompt,recipe:ref,previousPrompt:isFallback(recipe)?'':entry.recipePrompt||'',error},{signal});
            signal.throwIfAborted();
            if(reply.type==='ask')throw Object.assign(new Error(reply.question),{ask:true});
            if(reply.fallback){
                const reason=reply.fallbackReason||reply.aiError||t('模型未能生成有效配方','AI did not return a valid recipe');
                window.AiReportTrace.note?.(entry.id,t(`编译回退（第 ${attempt+1} 次）`,`Compile fallback (attempt ${attempt+1})`),reason,{error:true});
                if(reply.aiError||attempt>=1)throw new Error(reason);
                error=reason;continue;
            }
            recipe=reply.recipe;
            try{await runItem(entry,signal,recipe);entry.recipe=recipe;entry.recipePrompt=entry.prompt;return;}
            catch(problem){signal.throwIfAborted();error=problem.message||String(problem);}
        }
        throw new Error(error);
    }
    async function work(entry,label,job,signal=state.generation.signal,extracting=false){
        if(signal.aborted||item(entry.id)!==entry||state.busy.has(entry.id))return;
        const run={label,extracting};
        state.busy.set(entry.id,run);paint();
        try{await job(signal);}
        catch(error){if(!signal.aborted)entry.output={...(entry.output||{html:'',widgets:[]}),error:error.message||String(error)};}
        finally{if(state.busy.get(entry.id)===run){state.busy.delete(entry.id);render();}}
    }
    const build=(entry,signal)=>work(entry,t('AI 正在生成…','Building…'),s=>compileItem(entry,s),signal);
    const rerun=(entry,signal)=>entry.recipe?work(entry,t('正在计算…','Computing…'),s=>runItem(entry,s),signal):Promise.resolve();
    // Two at a time: each cell has its own sandbox run.
    async function queue(list,job,signal=state.generation.signal){
        const pending=[...list];
        const next=async()=>{while(!signal.aborted&&pending.length)await job(pending.shift(),signal);};
        await Promise.all([next(),next()]);
    }
    function resetGeneration(){
        state.generation.abort();
        state.generation=new AbortController();
        state.turn=null;state.busy.clear();dataCache.clear();
    }
    function stopGeneration(){
        resetGeneration();
        state.board.chat.push({role:'ai',kind:'note',text:t('已停止本次生成。','Generation stopped.')});
        paint();
    }
    const generating=()=>Boolean(state.turn||state.busy.size);

    // ── Canvas ───────────────────────────────────────────────────────────────────────────────────────────────
    const ZOOM_STOPS=[0.25,0.33,0.5,0.67,0.75,0.9,1,1.1,1.25,1.5,1.75,2];
    const clampZoom=v=>Math.max(0.15,Math.min(2.5,Math.round(v*100)/100));
    function scale(){
        const size=state.board.canvas;
        if(state.presenting)return Math.min(window.innerWidth/size.width,window.innerHeight/size.height);
        if(state.zoom!=='fit')return Number(state.zoom)||1;
        return Math.max(0.1,Math.min(1,(stage.clientWidth-48)/size.width,Math.max(120,stage.clientHeight-96)/size.height));
    }
    function updateZoomUi(){
        const bar=$('#biZoomBar');if(!bar||!state.board)return;
        const k=scale(),pct=Math.round(k*100);
        const val=$('#biZoomVal');if(val)val.textContent=`${pct}%`;
        const fitBtn=bar.querySelector('[data-zoom-set="fit"]');
        const fullBtn=bar.querySelector('[data-zoom-set="1"]');
        if(fitBtn)fitBtn.classList.toggle('is-active',state.zoom==='fit');
        if(fullBtn)fullBtn.classList.toggle('is-active',state.zoom!=='fit'&&Math.abs(Number(state.zoom)-1)<0.005);
        bar.querySelectorAll('.bi-zoom-panel [data-zoom-set]').forEach(btn=>{
            const v=btn.dataset.zoomSet;
            btn.classList.toggle('is-active',v==='fit'?state.zoom==='fit':state.zoom!=='fit'&&Math.abs(Number(v)-Number(state.zoom))<0.01);
        });
        const minus=bar.querySelector('[data-zoom-step="-1"]'),plus=bar.querySelector('[data-zoom-step="1"]');
        if(minus)minus.disabled=k<=ZOOM_STOPS[0]+0.005;
        if(plus)plus.disabled=k>=ZOOM_STOPS[ZOOM_STOPS.length-1]-0.005;
    }
    function setZoom(next){
        state.zoom=next==='fit'?'fit':String(clampZoom(Number(next)||1));
        layoutCanvas();
    }
    function stepZoom(dir){
        const cur=scale();
        if(dir>0){const next=ZOOM_STOPS.find(s=>s>cur+0.015)??ZOOM_STOPS[ZOOM_STOPS.length-1];setZoom(next);}
        else{const next=[...ZOOM_STOPS].reverse().find(s=>s<cur-0.015)??ZOOM_STOPS[0];setZoom(next);}
    }
    function layoutCanvas(){
        if(!state.board)return;
        const size=state.board.canvas,k=scale();
        const dark=Boolean(B.isDarkColor?.(size.background));
        canvasNode.classList.toggle('is-dark',dark);
        Object.assign(canvasNode.style,{width:size.width+'px',height:size.height+'px',transform:`scale(${k})`,background:size.background});
        canvasNode.style.backgroundImage=state.presenting?'none':'';
        Object.assign(scaler.style,{width:size.width*k+'px',height:size.height*k+'px'});
        updateZoomUi();
        marker?.sync?.();
        palette().forEach((color,index)=>canvasNode.style.setProperty('--kit-c'+index,color));
        canvasNode.style.setProperty('--air-accent',palette()[0]);
    }
    function itemHtml(entry){
        const busy=state.busy.get(entry.id)?.label,error=entry.output?.error,selected=state.selected===entry.id;
        const stateHtml=busy?`<div class="bi-item-state is-busy"><span class="bi-spin"></span>${esc(busy)}</div>`
            :error?`<div class="bi-item-state is-error"><strong>${t('这个格子没有生成成功','This cell failed')}</strong><span>${esc(error.slice(0,240))}</span><button type="button" data-item-build="${esc(entry.id)}">${t('重新生成','Rebuild')}</button></div>`
            :!entry.output?.html?`<div class="bi-item-state is-idle">${entry.prompt?`<span>${esc(entry.prompt.slice(0,120))}</span><button type="button" data-item-build="${esc(entry.id)}">${t('生成','Build')}</button>`:`<span>${t('选中后在右边说说这个格子要展示什么','Select and describe what this cell shows')}</span>`}</div>`:'';
        return `<div class="bi-item${selected?' is-selected':''}${entry.frame===false?' is-frameless':''}${entry.y<28?' is-top':''}${fresh.has(entry.id)&&!busy&&!error?' is-fresh':''}" data-cell="${esc(entry.id)}" style="left:${entry.x}px;top:${entry.y}px;width:${entry.w}px;height:${entry.h}px">
            <div class="bi-item-body air-output" data-zoom="${B.scaleOf(entry,state.board.canvas)}" style="zoom:${B.scaleOf(entry,state.board.canvas)}">${entry.output?.html&&!error?entry.output.html:''}</div>${stateHtml}
            <div class="bi-grip" data-grip title="${esc(t('拖动移动','Drag to move'))}">⠿ ${esc(entry.title||t('格子','Cell'))}</div><span class="bi-handle" data-resize title="${esc(t('拖动调整大小','Drag to resize'))}"></span></div>`;
    }
    function paintCanvas(){
        if(!state.board)return;
        layoutCanvas();
        const dark=Boolean(B.isDarkColor?.(state.board.canvas?.background));
        canvasNode.innerHTML=state.board.items.map(itemHtml).join('')+(state.board.items.length?'':`<div class="bi-empty"><span class="bi-empty-icon" aria-hidden="true">🧩</span>${t('说一句话，就有一块看板','One sentence, one board')}<small>${t('在右边说说想看什么，或点一个例子；也可以双击画布自己加格子','Describe it on the right, pick an example, or double-click to add a cell')}</small><div class="bi-empty-picks">${EXAMPLES().slice(0,3).map(text=>`<button type="button" data-choice="${esc(text)}">${esc(text.split('：')[0])}</button>`).join('')}</div></div>`);
        fresh.clear();
        fitBodies(canvasNode);
        window.AiReportWidgets.hydrate(canvasNode,(cellId,widgetId)=>item(cellId)?.output?.widgets?.find(widget=>widget.id===widgetId),{palette:palette(),interactive:{editing:false,lang:lang()},dark});
    }
    // Content taller than its cell is scaled down to fit (never below 60% of the cell's size), so nothing is cut off.
    function fitBodies(root){
        for(const body of root.querySelectorAll('.bi-item-body')){
            const base=Number(body.dataset.zoom)||1;body.style.zoom=base;
            if(!body.firstElementChild)continue;
            const over=body.scrollHeight/Math.max(1,body.clientHeight);
            if(over>1.02)body.style.zoom=String(Math.max(base*0.6,base/over*0.98).toFixed(3));
        }
    }
    function paint(){paintCanvas();paintSide();toolbar();}
    const render=paint;

    // Moving and resizing: snapped to the grid, kept on the canvas; template cells redraw at the new size.
    let drag=null;
    canvasNode.addEventListener('pointerdown',event=>{
        if(state.presenting||marker?.active())return;
        const node=event.target.closest('[data-cell]');if(!node)return;
        // Buttons in a cell (rebuild…) act on click; selecting first would redraw the cell and swallow that click.
        if(event.target.closest('[data-item-build]'))return;
        const entry=item(node.dataset.cell),grip=event.target.closest('[data-grip]'),resize=event.target.closest('[data-resize]');
        if(state.selected!==entry.id){state.selected=entry.id;state.focus=entry.id;paint();}
        if(!grip&&!resize)return;
        event.preventDefault();
        drag={id:entry.id,mode:resize?'resize':'move',x:event.clientX,y:event.clientY,start:{x:entry.x,y:entry.y,w:entry.w,h:entry.h},k:scale(),before:snapshot()};
        node.classList.add('is-dragging');canvasNode.setPointerCapture(event.pointerId);
    });
    const clearGuides=()=>canvasNode.querySelectorAll('.bi-guide').forEach(el=>el.remove());
    function snapWithGuides(entry,mode,size){
        clearGuides();
        const others=state.board.items.filter(o=>o.id!==entry.id);
        const xs=[0,size.width/2,size.width,...others.flatMap(o=>[o.x,o.x+o.w/2,o.x+o.w])];
        const ys=[0,size.height/2,size.height,...others.flatMap(o=>[o.y,o.y+o.h/2,o.y+o.h])];
        const T=8;let gx=null,gy=null;
        if(mode==='move'){
            for(const p of xs){
                if(Math.abs(entry.x-p)<=T){entry.x=Math.round(p);gx=p;break;}
                if(Math.abs(entry.x+entry.w/2-p)<=T){entry.x=Math.round(p-entry.w/2);gx=p;break;}
                if(Math.abs(entry.x+entry.w-p)<=T){entry.x=Math.round(p-entry.w);gx=p;break;}
            }
            for(const p of ys){
                if(Math.abs(entry.y-p)<=T){entry.y=Math.round(p);gy=p;break;}
                if(Math.abs(entry.y+entry.h/2-p)<=T){entry.y=Math.round(p-entry.h/2);gy=p;break;}
                if(Math.abs(entry.y+entry.h-p)<=T){entry.y=Math.round(p-entry.h);gy=p;break;}
            }
            entry.x=Math.max(0,Math.min(size.width-entry.w,entry.x));
            entry.y=Math.max(0,Math.min(size.height-entry.h,entry.y));
        }else{
            for(const p of xs){if(Math.abs(entry.x+entry.w-p)<=T&&p-entry.x>=160){entry.w=Math.round(p-entry.x);gx=p;break;}}
            for(const p of ys){if(Math.abs(entry.y+entry.h-p)<=T&&p-entry.y>=100){entry.h=Math.round(p-entry.y);gy=p;break;}}
        }
        if(gx!==null){const g=document.createElement('div');g.className='bi-guide';Object.assign(g.style,{left:gx+'px',top:'0',width:'1px',height:size.height+'px'});canvasNode.append(g);}
        if(gy!==null){const g=document.createElement('div');g.className='bi-guide';Object.assign(g.style,{left:'0',top:gy+'px',width:size.width+'px',height:'1px'});canvasNode.append(g);}
    }
    canvasNode.addEventListener('pointermove',event=>{
        if(!drag)return;
        const entry=item(drag.id),size=state.board.canvas,dx=(event.clientX-drag.x)/drag.k,dy=(event.clientY-drag.y)/drag.k;
        if(drag.mode==='move'){entry.x=Math.max(0,Math.min(size.width-entry.w,B.snap(drag.start.x+dx)));entry.y=Math.max(0,Math.min(size.height-entry.h,B.snap(drag.start.y+dy)));}
        else{entry.w=Math.max(160,Math.min(size.width-entry.x,B.snap(drag.start.w+dx)));entry.h=Math.max(100,Math.min(size.height-entry.y,B.snap(drag.start.h+dy)));}
        snapWithGuides(entry,drag.mode,size);
        const node=canvasNode.querySelector(`[data-cell="${CSS.escape(entry.id)}"]`);Object.assign(node.style,{left:entry.x+'px',top:entry.y+'px',width:entry.w+'px',height:entry.h+'px'});
        marker?.sync?.();
    });
    const endDrag=()=>{
        if(!drag)return;const current=drag;drag=null;clearGuides();const entry=item(current.id);
        canvasNode.querySelector(`[data-cell="${CSS.escape(current.id)}"]`)?.classList.remove('is-dragging');
        marker?.sync?.();
        if(!entry||(entry.x===current.start.x&&entry.y===current.start.y&&entry.w===current.start.w&&entry.h===current.start.h))return;
        state.undo.push(current.before);state.redo=[];
        if(current.mode==='resize'&&entry.recipe&&viewOf(entry))rerun(entry);else paint();
    };
    canvasNode.addEventListener('pointerup',endDrag);
    canvasNode.addEventListener('pointercancel',endDrag);
    canvasNode.addEventListener('dblclick',event=>{
        if(state.presenting||event.target.closest('[data-cell],.bi-empty-picks'))return;
        const box=canvasNode.getBoundingClientRect(),k=scale(),size=state.board.canvas;
        checkpoint();
        const entry=B.item({x:B.snap((event.clientX-box.left)/k-240),y:B.snap((event.clientY-box.top)/k-160),w:480,h:320},size);
        state.board.items.push(entry);state.selected=entry.id;state.focus=entry.id;paint();side.querySelector('.bi-composer textarea')?.focus();
    });
    canvasNode.addEventListener('click',event=>{
        const pick=event.target.closest('.bi-empty [data-choice]');if(pick)return send(pick.dataset.choice);
        const button=event.target.closest('[data-item-build]');if(button){const entry=item(button.dataset.itemBuild);if(entry?.prompt){state.selected=entry.id;state.focus=entry.id;build(entry);}return;}
        if(!event.target.closest('[data-cell]')&&state.selected&&!drag){state.selected=null;state.focus=null;paint();}
    });

    // Marking: template cells get new display settings straight away; anything else goes to the board conversation.
    function updateMarkUi(){
        const button=$('[data-bi=mark]');
        const count=(state.board?.marks?.length)||0;
        const on=!!marker?.active?.();
        if(button){
            button.classList.toggle('is-active',on);
            button.innerHTML=`${on?esc(t('完成标记','Done marking')):esc(t('📍 标记','📍 Mark'))}${count?`<span class="bi-mark-count">${count}</span>`:''}`;
        }
        const clearBtn=$('[data-bi="clear-marks"]'),badge=$('#biMarkCountBadge');
        if(clearBtn)clearBtn.hidden=!count;
        if(badge)badge.textContent=String(count);
    }
    const marker=window.AiReportMarker?.create({
        root:canvasNode,
        layer:scaler,
        t,
        onMark:(id,mark)=>markItem(id,mark),
        onChange:()=>{updateMarkUi();},
        onMarksChange:list=>{
            if(!state.board)return;
            state.board.marks=list;
            updateMarkUi();
            toolbar();
        }
    });
    async function markItem(id,mark){
        const entry=item(id);if(!entry||generating())return;state.selected=id;state.focus=id;
        const where=[mark.slot&&t(`分区 ${mark.slot}`,`slot ${mark.slot}`),mark.kind==='chart'?t('图表','chart'):mark.text&&`“${mark.text}”`].filter(Boolean).join(' · ');
        const text=`📍 ${entry.title||t('格子','Cell')}${where?`（${where}）`:''}：${mark.note}`;
        return send(text,mark);
    }
    // One sentence → new display settings (template and parameters), without rebuilding the cell. False when the
    // request needs more than display settings; the caller then hands it to the board conversation.
    async function adjust(entry,note,target,signal){
        const view=viewOf(entry),free=!view&&entry.recipe?T.freeParams(entry.recipe.render):null;
        if(!view&&!free)return false;
        let done=false;
        await work(entry,t('正在调整…','Adjusting…'),async()=>{
            const reply=await window.AiReportTrace.post(entry.id,t('调整展示','Adjust display'),'/api/ai-report/cell/adjust',{...(view?{view}:{params:free.defs}),prompt:entry.prompt,note,target},{signal}).catch(()=>null);
            signal.throwIfAborted();
            let change=null;
            if(reply?.type==='view'&&reply.view&&view)change={render:T.renderSource(reply.view),prompt:T.withDescription(entry.prompt,reply.view)};
            else if(reply?.type==='params'&&reply.values&&free){const code=T.setFreeParams(entry.recipe.render,reply.values);change={render:code,prompt:T.withFreeDescription(entry.prompt,T.freeParams(code).defs)};}
            if(!change||change.render===entry.recipe.render)return;
            const draft={...entry};
            applyChange(draft,change,false);
            try{await runItem(draft,signal);}catch(error){
                signal.throwIfAborted();
                draft.output={...(draft.output||{html:'',widgets:[]}),error:error.message||String(error)};
                await compileItem(draft,signal);
            }
            signal.throwIfAborted();
            checkpoint();
            const {recipe,prompt,recipePrompt,output}=draft;
            Object.assign(entry,{recipe,prompt,recipePrompt,output});done=true;
            state.board.chat.push({role:'ai',text:reply.reply||t('已调整。','Adjusted.')});
        },signal);
        return done;
    }
    // "字大一点 / 缩小一些": the cell's size factor moves one step, no AI involved.
    const SIZE_WORDS=/^(请|帮我|把|将|让)?(这个|这格|格子|整体|内容|字号|字体|文字|字|图表|图|的|都|再|稍微|稍|调|放|变|改|弄|得)*(大|小)(一点点|一点|一些|点|些|一号|一档)?[。.!！~～]*$/;
    function resize(entry,text){
        const match=String(text).trim().match(SIZE_WORDS);if(!match||!entry.recipe)return false;
        const steps=window.AiReportParamPanel.SCALES,now=B.scaleOf(entry,state.board.canvas),up=match[3]==='大';
        const next=up?steps.find(value=>value>now+0.001):[...steps].reverse().find(value=>value<now-0.001);
        if(!next){state.board.chat.push({role:'ai',kind:'note',text:up?t('已经是最大了。','Already the largest.'):t('已经是最小了。','Already the smallest.')});return true;}
        checkpoint();entry.scale=next;
        state.board.chat.push({role:'ai',text:t(`字号和图表调到 ${next}×。`,`Size set to ${next}×.`)});
        rerun(entry);return true;
    }
    function applyChange(entry,change,run=true){
        const synced=entry.recipePrompt===entry.prompt;
        entry.recipe={...entry.recipe,render:change.render};entry.prompt=change.prompt;if(synced)entry.recipePrompt=entry.prompt;
        if(run)rerun(entry);
    }
    // A cell whose code has no settings yet: one AI step pulls its display values into kit.params; nothing else changes.
    async function extractItem(entry){
        const before=entry.recipe;
        await work(entry,t('正在整理可调设置…','Making settings…'),async signal=>{
            const reply=await window.AiReportTrace.post(entry.id,t('整理可调设置','Make settings'),'/api/ai-report/cell/params',{render:entry.recipe.render,prompt:entry.prompt},{signal});
            signal.throwIfAborted();
            if(!reply.render||!T.freeParams(reply.render))throw new Error(t('没能整理出可调设置，可以在对话里直接说要改什么','No settings found; describe the change in the conversation'));
            checkpoint();
            const recipe={...before,render:reply.render};
            await runItem(entry,signal,recipe);entry.recipe=recipe;
            const synced=entry.recipePrompt===entry.prompt;entry.prompt=T.withFreeDescription(entry.prompt,T.freeParams(reply.render).defs);if(synced)entry.recipePrompt=entry.prompt;
        },state.generation.signal,true);
    }

    // ── Side panel: one conversation. A selected cell shows as a slim bar above the message box; everything
    //    else about it (name, prompt, display settings, copy, delete) sits behind "设置" and is closed by default.
    function cellBar(entry){
        const busy=state.busy.has(entry.id),changed=entry.prompt&&entry.prompt!==entry.recipePrompt,open=state.advanced;
        const chips=entry.recipe?[['say',t('字大一点','Bigger text')],['say',t('字小一点','Smaller text')],['fill',t('标题改成：','Change the title to: '),t('改标题','Rename title')],['say',t('换一种图表样式','Try another chart style'),t('换个样式','Another style')]]:[];
        const settings=!open?'':`<div class="bi-adv">
            <label>${t('名称','Name')}<input data-item-title value="${esc(entry.title)}" maxlength="80"></label>
            <label>${t('提示词','Prompt')}<textarea data-item-prompt rows="3" ${busy?'disabled':''} placeholder="${esc(t('这个格子展示什么','What this cell shows'))}">${esc(entry.prompt)}</textarea></label>
            ${entry.recipe?`<div class="bi-view">${window.AiReportParamPanel.html({recipe:entry.recipe,scale:entry.scale||null,autoScale:B.autoScale(state.board.canvas),t,lang:lang(),busy,skip:['height'],extracting:state.busy.get(entry.id)?.extracting})}</div>`:''}
            <div class="bi-row"><button type="button" class="bi-primary" data-item-action="build" ${busy||!entry.prompt?'disabled':''}>${entry.recipe?(changed?t('按提示词重新生成','Rebuild from prompt'):t('重新生成','Rebuild')):t('生成','Build')}</button>
                <button type="button" data-item-action="frame">${entry.frame===false?t('显示卡片底','Show card'):t('去掉卡片底','No card')}</button>
                <button type="button" data-item-action="duplicate">${t('复制','Duplicate')}</button><button type="button" data-item-action="delete" class="bi-danger">${t('删除','Delete')}</button></div>
            <p class="bi-pos">${entry.x}, ${entry.y} · ${entry.w}×${entry.h}　${t('方向键微调位置','Arrow keys nudge')}</p></div>`;
        return `<div class="bi-cell${open?' is-open':''}">
            <div class="bi-cell-head"><span class="bi-cell-name" title="${esc(t('接下来说的话只改这个格子','What you say next changes only this cell'))}">${esc(entry.title||t('选中的格子','Selected cell'))}</span>
                <button type="button" class="bi-link" data-advanced aria-expanded="${open}">${t('设置','Settings')}<i aria-hidden="true"></i></button>
                <button type="button" class="bi-x" data-unfocus aria-label="${esc(t('取消选中，改为说整个看板','Deselect and talk about the whole board'))}" title="${esc(t('取消选中','Deselect'))}">✕</button></div>
            ${settings}${chips.length&&!open?`<div class="bi-chips">${chips.map(([mode,text,label])=>`<button type="button" data-${mode}="${esc(text)}" ${busy?'disabled':''}>${esc(label||text)}</button>`).join('')}</div>`:''}</div>`;
    }
    const EXAMPLES=()=>[
        t('做一个 16:9 的运维质量看板：顶部核心指标，中间近 6 个月趋势和各运营商达标对比，底部未达标明细','A 16:9 operations dashboard: KPIs on top, 6-month trends and per-operator targets, failing items below'),
        t('做一页 A4 竖向的月度汇报：标题、结论、关键指标、问题清单','An A4 portrait monthly summary: title, conclusion, key metrics, issues'),
        t('做一个 32:9 的超宽大屏，突出告警和故障分布','A 32:9 video wall highlighting alarms and faults'),
        t('现在有哪些数据可以用？','What data is available?'),
    ];
    function chatHtml(){
        const log=state.board.chat.map((entry,index)=>{
            const choices=entry.choices?.length&&index===state.board.chat.length-1?`<div class="bi-choices">${entry.choices.map(choice=>`<button type="button" data-choice="${esc(choice)}">${esc(choice)}</button>`).join('')}</div>`:'';
            return `<div class="bi-msg is-${entry.kind==='note'?'note':entry.role}${index>=shownMessages?' is-new':''}">${esc(entry.text)}${choices}</div>`;}).join('');
        const focused=state.selected&&item(state.selected);
        // 选中格子时先给出这个格子自己的来历：用户怎么说的、AI 整理成的格子提示词（照着它就能重新生成）
        const story=focused&&focused.chat?.length?`<details class="bi-cell-story" open><summary>${esc(t(`「${focused.title||'这个格子'}」是怎么做出来的`,`How “${focused.title||'this cell'}” was made`))}</summary>${focused.chat.map(entry=>`<div class="bi-msg is-${entry.role}${entry.kind==='prompt'?' is-prompt':''}">${entry.kind==='prompt'?`<b>${t('格子提示词','Cell prompt')}</b>`:''}${esc(entry.text)}</div>`).join('')}</details>`:'';
        const empty=state.board.chat.length||story?'':`<div class="bi-examples"><p>${t('说说想看什么，AI 会排好看板并取数生成。','Say what you want to see; the AI lays out the board and builds it.')}</p>${EXAMPLES().map(text=>`<button type="button" data-choice="${esc(text)}">${esc(text)}</button>`).join('')}</div>`;
        const entry=state.selected&&item(state.selected),stoppingAvailable=generating();
        const hint=entry?(entry.recipe?t('说说这个格子要怎么改…','How should this cell change…'):t('这个格子要展示什么…','What should this cell show…')):t('说说想做什么看板，或要怎么改…','Describe the board, or what to change…');
        return `<div class="bi-chat"><div class="bi-side-head"><span>${t('对话','Conversation')}</span>${state.board.chat.length?`<button type="button" class="bi-link" data-bi-clear title="${esc(t('清空对话记录（看板不变）','Clear the conversation (the board stays)'))}">${t('清空','Clear')}</button>`:''}</div>
            <div class="bi-log">${story}${empty}${log}${stoppingAvailable?`<div class="bi-msg is-ai">${t('AI 正在处理','Working')}<span class="bi-typing" aria-hidden="true"><i></i><i></i><i></i></span></div>`:''}</div>
            <div class="bi-dock">${entry?cellBar(entry):''}<form class="bi-chat-form" data-composer><div class="bi-composer"><textarea class="bi-composer-input" rows="1" maxlength="4000" aria-label="${esc(t('消息','Message'))}" placeholder="${esc(hint)}" ${stoppingAvailable?'disabled':''}></textarea><div class="bi-composer-bar"><small>${t('Enter 发送 · Shift+Enter 换行','Enter to send · Shift+Enter for a new line')}</small><button type="${stoppingAvailable?'button':'submit'}" ${stoppingAvailable?'data-bi-stop':'disabled'} class="bi-send${stoppingAvailable?' is-stop':''}" aria-label="${esc(stoppingAvailable?t('停止','Stop'):t('发送','Send'))}" title="${esc(stoppingAvailable?t('停止当前回复','Stop generating'):t('发送','Send'))}">${stoppingAvailable?'<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2.5"/></svg>':'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>'}</button></div></div></form></div></div>`;
    }
    // Only messages and panels that are new animate in; redraws of what is already shown stay still.
    let shownMessages=Infinity,shownPanel='';
    function fitComposer(input){
        if(!input)return;
        input.style.height='auto';
        input.style.height=Math.min(input.scrollHeight,200)+'px';
        const button=side.querySelector('.bi-send');
        if(button&&!generating())button.disabled=!input.value.trim()||input.disabled;
    }
    function paintSide(){
        if(!state.board){side.innerHTML='';return;}
        const keep=side.querySelector('.bi-composer textarea')?.value||'',log=side.querySelector('.bi-log'),bottom=log?log.scrollHeight-log.scrollTop-log.clientHeight<40:true;
        const entry=state.selected&&item(state.selected);
        side.innerHTML=chatHtml();
        shownMessages=state.board.chat.length;
        const panel=side.querySelector('.bi-cell');if(panel&&entry&&shownPanel!==entry.id)panel.classList.add('is-new');shownPanel=entry?.id||'';
        const input=side.querySelector('.bi-composer textarea');if(input){if(keep)input.value=keep;fitComposer(input);}
        const nextLog=side.querySelector('.bi-log');if(nextLog&&bottom)nextLog.scrollTop=nextLog.scrollHeight;
    }
    side.addEventListener('change',event=>{
        const entry=state.selected&&item(state.selected);if(!entry)return;
        const P=window.AiReportParamPanel;
        if(P.isScale(event.target)){checkpoint();const value=P.readScale(side);if(value)entry.scale=value;else delete entry.scale;paintCanvas();if(entry.recipe)rerun(entry);return;}
        if(P.isInput(event.target)&&entry.recipe){const change=P.read(side,entry.recipe,entry.prompt);if(change){checkpoint();applyChange(entry,change);}return;}
        if(event.target.matches('[data-item-title]')){checkpoint();entry.title=event.target.value.trim().slice(0,80);paintCanvas();toolbar();return;}
        // No redraw here: the change fires as the user clicks Build, and redrawing would swallow that click.
        if(event.target.matches('[data-item-prompt]')){checkpoint();entry.prompt=event.target.value.trim().slice(0,4000);toolbar();}
    });
    side.addEventListener('click',event=>{
        const choice=event.target.closest('[data-choice]');if(choice)return send(choice.dataset.choice);
        if(event.target.closest('[data-unfocus]')){state.selected=null;state.focus=null;return paint();}
        if(event.target.closest('[data-advanced]')){state.advanced=!state.advanced;return paintSide();}
        const say=event.target.closest('[data-say]');if(say)return send(say.dataset.say);
        const fill=event.target.closest('[data-fill]');if(fill){const input=side.querySelector('.bi-composer textarea');input.value=fill.dataset.fill;fitComposer(input);input.focus();return;}
        if(event.target.closest('[data-bi-stop]')){stopGeneration();return;}
        if(event.target.closest('[data-bi-clear]')){checkpoint();state.board.chat=[];return paintSide();}
        if(event.target.closest('[data-pp-extract]')){const entry=state.selected&&item(state.selected);if(entry?.recipe)extractItem(entry);return;}
        if(event.target.closest('.bi-composer')&&!event.target.closest('button')){side.querySelector('.bi-composer textarea')?.focus();return;}
        const action=event.target.closest('[data-item-action]')?.dataset.itemAction,entry=state.selected&&item(state.selected);if(!action||!entry)return;
        if(action==='build'){const prompt=side.querySelector('[data-item-prompt]')?.value.trim();if(prompt&&prompt!==entry.prompt){checkpoint();entry.prompt=prompt;}if(entry.prompt)build(entry);return;}
        checkpoint();
        if(action==='frame'){if(entry.frame===false)delete entry.frame;else entry.frame=false;return paint();}
        if(action==='duplicate'){const copy={...JSON.parse(JSON.stringify(entry)),id:B.uid('item'),x:Math.min(state.board.canvas.width-entry.w,entry.x+24),y:Math.min(state.board.canvas.height-entry.h,entry.y+24)};state.board.items.push(copy);state.selected=copy.id;state.focus=copy.id;return paint();}
        if(action==='delete'){state.board.items=state.board.items.filter(other=>other.id!==entry.id);state.board.marks=(state.board.marks||[]).filter(m=>m.cellId!==entry.id);marker?.load?.(state.board.marks,{silent:true});state.selected=null;state.focus=null;return paint();}
    });
    // Build is usable as soon as there is something to build from, before the prompt field loses focus.
    side.addEventListener('input',event=>{
        if(event.target.matches('.bi-composer textarea'))fitComposer(event.target);
        if(!event.target.matches('[data-item-prompt]'))return;
        const button=side.querySelector('[data-item-action="build"]'),entry=state.selected&&item(state.selected);
        if(button&&entry)button.disabled=state.busy.has(entry.id)||!event.target.value.trim();
    });
    side.addEventListener('submit',event=>{if(!event.target.matches('[data-composer]'))return;event.preventDefault();const input=event.target.querySelector('textarea'),text=input.value.trim();if(text){input.value='';fitComposer(input);send(text);}});
    side.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229&&event.target.matches('.bi-composer textarea')){event.preventDefault();event.target.form.requestSubmit();}});

    // ── Conversation → plan → only new or changed cells are built ─────────────────────────────────────────────
    const brief=()=>({name:state.board.name,canvas:state.board.canvas,items:state.board.items.map(entry=>({id:entry.id,title:entry.title,x:entry.x,y:entry.y,w:entry.w,h:entry.h,prompt:entry.prompt}))});
    async function send(text,mark=null){
        if(generating()||!state.board)return;
        const focusId=state.focus||'',signal=state.generation.signal;
        state.turn=signal;
        state.board.chat.push({role:'user',text});
        const focusedCell=focusId&&item(focusId),promptBefore=focusedCell?.prompt;
        if(focusedCell)focusedCell.chat=[...(focusedCell.chat||[]),{role:'user',text}].slice(-B.LIMITS.chat);
        paintSide();
        try{
            const target=focusId&&item(focusId);
            if(target){
                // An empty cell takes the sentence as its prompt; size words need no AI rebuild.
                if(!mark&&!target.recipe&&!target.prompt){
                    checkpoint();target.prompt=text.slice(0,4000);await build(target,signal);return;
                }
                if(!mark&&resize(target,text))return;
                const where=mark?{slot:mark.slot,text:mark.text,kind:mark.kind,title:mark.title}:{};
                const done=await adjust(target,mark?.note||text,where,signal);
                signal.throwIfAborted();
                if(done)return;
            }
            const reply=await window.AiReportTrace.post(BOARD,t('看板对话','Board conversation'),'/api/ai-report/bi/plan',{month:month(),message:text,chat:state.board.chat.slice(0,-1),board:brief(),focus:focusId},{signal});
            signal.throwIfAborted();
            if(reply.type==='plan')await applyPlan(reply,focusId,text,signal);
            else if(reply.type==='ask')state.board.chat.push({role:'ai',text:reply.question,choices:reply.choices||[]});
            else state.board.chat.push({role:'ai',text:reply.text||t('（没有回答）','(No answer)')});
        }catch(error){
            if(!signal.aborted)state.board.chat.push({role:'ai',kind:'note',text:t('出错了：','Error: ')+(error.message||error)});
        }finally{
            // 格子的提示词变了就记进它自己的对话，下次点开能看到“这句话 → 这段提示词”
            if(focusedCell&&item(focusId)===focusedCell&&focusedCell.prompt&&focusedCell.prompt!==promptBefore)focusedCell.chat=[...focusedCell.chat,{role:'ai',kind:'prompt',text:focusedCell.prompt}].slice(-B.LIMITS.chat);
            if(state.turn===signal){state.turn=null;paint();}
        }
    }
    async function applyPlan(plan,focusId,text,signal){
        checkpoint();
        const before=new Map(state.board.items.map(entry=>[entry.id,entry]));
        state.board.name=plan.name||state.board.name;state.board.canvas=plan.canvas;
        state.board.items=plan.items.map(next=>{const old=before.get(next.id);return old?{...old,title:next.title,x:next.x,y:next.y,w:next.w,h:next.h,prompt:next.prompt}:next;});
        // Talking about one cell always changes it: when the plan kept its prompt word for word, the request is added to it.
        const focused=focusId&&state.board.items.find(entry=>entry.id===focusId);
        if(focused&&focused.recipe&&focused.prompt===before.get(focusId)?.prompt)focused.prompt=`${focused.prompt}\n${text}`.slice(0,4000);
        const toBuild=state.board.items.filter(entry=>!entry.recipe||entry.prompt!==entry.recipePrompt);
        const toFit=state.board.items.filter(entry=>!toBuild.includes(entry)&&viewOf(entry)&&(()=>{const old=before.get(entry.id);return old&&(old.w!==entry.w||old.h!==entry.h);})());
        state.board.chat.push({role:'ai',text:`${plan.reply||t('看板已更新。','Board updated.')}${toBuild.length?t(`\n正在生成 ${toBuild.length} 个格子…`,`\nBuilding ${toBuild.length} cells…`):''}`});
        if(state.selected&&!item(state.selected)){state.selected=null;state.focus=null;}
        paint();
        await Promise.all([queue(toBuild,build,signal),queue(toFit,rerun,signal)]);
        signal.throwIfAborted();
        if(toBuild.length){const failed=toBuild.filter(entry=>entry.output?.error).length;state.board.chat.push({role:'ai',kind:'note',text:failed?t(`${toBuild.length-failed} 个格子已生成，${failed} 个没成功（点格子上的“重新生成”，或在对话里补充说明）`,`${toBuild.length-failed} built, ${failed} failed`):t(`${toBuild.length>1?`${toBuild.length} 个格子都`:'格子'}生成好了。拖动 ⠿ 可移动，右下角可调大小；选中格子后直接说要怎么改。`,`All ${toBuild.length} cells built.`)});paintSide();}
    }

    // ── Boards: list, open, save, new, copy, rename, delete ──────────────────────────────────────────────────
    function toolbar(){
        if(!state.board)return;
        $('#biName').textContent=state.board.name;document.title=`${state.board.name} - AI BI`;
        $('#biMonth').value=month();
        const size=state.board.canvas,preset=B.PRESETS.find(item=>item.width===size.width&&item.height===size.height);
        $('#biPreset').innerHTML=B.PRESETS.map(item=>`<option value="${item.id}" ${preset?.id===item.id?'selected':''}>${esc(lang()==='en'?item.labelEn:item.label)}</option>`).join('')+`<option value="custom" ${preset?'':'selected'}>${t('自定义','Custom')}</option>`;
        $('#biWidth').value=size.width;$('#biHeight').value=size.height;
        const undoBtn=$('[data-bi=undo]'),redoBtn=$('[data-bi=redo]');
        if(undoBtn)undoBtn.disabled=!state.undo.length;
        if(redoBtn)redoBtn.disabled=!state.redo.length;
        updateMarkUi();
        updateZoomUi();
        $('#biList').innerHTML=state.boards.map(entry=>`<button type="button" data-open="${esc(entry.id)}" aria-current="${entry.id===state.board.id}" title="${esc(entry.name)}"><span>${esc(entry.name)}</span><small>${entry.canvas?`${entry.canvas.width}×${entry.canvas.height} · `:''}${entry.items||0} ${t('格','cells')}</small></button>`).join('')||`<p class="bi-pos" style="padding:6px 10px">${t('还没有保存的看板','No saved boards yet')}</p>`;
        status('');
    }
    async function loadBoards(){try{state.boards=await API.get('/api/ai-bi/boards');}catch(_){state.boards=[];}}
    async function confirmDiscard(hostConfirm){
        if(!dirty())return true;
        const message=t('当前看板有未保存的修改，放弃这些修改吗？','Discard unsaved changes to this board?');
        if(hostConfirm)return hostConfirm(message);
        return window.AppDialog?.confirm
            ? window.AppDialog.confirm(message,{confirmText:t('放弃修改','Discard')})
            : window.confirm(message);
    }
    function adopt(board){resetGeneration();shownMessages=Infinity;state.board=B.normalize(board);state.board.month||=previousMonth();state.saved=snapshot();state.selected=null;state.focus=null;state.undo=[];state.redo=[];marker?.load?.(state.board.marks||[],{silent:true});render();}
    async function openBoard(id){if(!await confirmDiscard())return;try{adopt(await API.get('/api/ai-bi/boards/'+encodeURIComponent(id)));refreshMissing();}catch(error){status(error.message);}}
    async function newBoard(){if(!await confirmDiscard())return;adopt({name:t('未命名看板','Untitled board'),month:month(),canvas:{width:1920,height:1080}});}
    async function save(){
        if(!state.board)return;
        try{status(t('正在保存…','Saving…'));const saved=await API.post('/api/ai-bi/boards',state.board);state.board.id=saved.id;state.board.updatedAt=saved.updatedAt;state.saved=snapshot();await loadBoards();toolbar();status(t('已保存','Saved'));}
        catch(error){status(t('保存失败：','Save failed: ')+error.message);}
    }
    async function ask(message,value){return window.AppDialog?.prompt?await window.AppDialog.prompt(message,{defaultValue:value}):window.prompt(message,value);}
    // Cells saved without their output (or from another month) are recomputed locally on open.
    function refreshMissing(){queue(state.board.items.filter(entry=>entry.recipe&&(!entry.output?.html||entry.output.month!==month())&&!entry.output?.error),rerun);}

    // Smooth animated dropdown close helper for all <details class="bi-menu">
    function closeMenu(menu){
        if(!menu||!menu.open||menu.classList.contains('is-closing'))return;
        menu.classList.add('is-closing');
        window.setTimeout(()=>{menu.open=false;menu.classList.remove('is-closing');},150);
    }
    function closeAllMenus(except=null){document.querySelectorAll('.bi-menu[open]').forEach(menu=>{if(menu!==except)closeMenu(menu);});}
    document.querySelectorAll('.bi-menu > summary').forEach(sum=>{
        sum.addEventListener('click',event=>{
            const menu=sum.parentElement;
            if(!menu)return;
            if(menu.open){event.preventDefault();closeMenu(menu);}
            else closeAllMenus(menu);
        });
    });

    $('.bi-toolbar').addEventListener('click',async event=>{
        const button=event.target.closest('button');if(!button)return;const menu=button.closest('details');if(menu)closeMenu(menu);
        if(button.dataset.open)return openBoard(button.dataset.open);
        const action=button.dataset.bi;
        if(action==='undo')return undo();
        if(action==='redo')return redo();
        if(action==='clear-marks'){checkpoint();marker?.clearAll();return status(t('已清空画布标记','Cleared all pins'));}
        if(action==='save')return save();
        if(action==='new')return newBoard();
        if(action==='mark')return marker?.toggle();
        if(action==='refresh'){dataCache.clear();return queue(state.board.items.filter(entry=>entry.recipe),rerun);}
        if(action==='present')return present(true);
        if(action==='export')return exportHtml();
        if(action==='rename'){const name=await ask(t('看板名称','Board name'),state.board.name);if(name&&name.trim()){checkpoint();state.board.name=name.trim().slice(0,120);render();}return;}
        if(action==='copy'){const name=await ask(t('另存为','Save as'),state.board.name+t(' 副本',' copy'));if(name&&name.trim()){resetGeneration();state.board={...JSON.parse(snapshot()),id:'',name:name.trim().slice(0,120)};state.saved='';await save();}return;}
        if(action==='delete'){if(!state.board.id)return newBoard();const ok=window.AppDialog?.confirm?await window.AppDialog.confirm(t('删除这个看板？删除后无法恢复。','Delete this board? This cannot be undone.'),{tone:'danger',confirmText:t('删除','Delete')}):confirm(t('删除这个看板？','Delete this board?'));if(!ok)return;
            try{await API.delete('/api/ai-bi/boards/'+encodeURIComponent(state.board.id));state.saved=snapshot();await loadBoards();if(state.boards.length)await openBoard(state.boards[0].id);else adopt({name:t('未命名看板','Untitled board'),month:month()});}catch(error){status(error.message);}}
    });
    $('#biMonth').addEventListener('change',event=>{if(!B.validMonth(event.target.value))return;checkpoint();resetGeneration();state.board.month=event.target.value;paint();queue(state.board.items.filter(entry=>entry.recipe),rerun);});
    function resizeCanvas(width,height){
        checkpoint();state.board.canvas=B.canvas({...state.board.canvas,width,height});const size=state.board.canvas;
        // Cells keep their place and shrink to fit when the canvas gets smaller.
        state.board.items=state.board.items.map(entry=>{const w=Math.min(entry.w,size.width),h=Math.min(entry.h,size.height);return {...entry,w,h,x:Math.min(entry.x,size.width-w),y:Math.min(entry.y,size.height-h)};});
        paint();queue(state.board.items.filter(entry=>viewOf(entry)),rerun);
    }
    $('#biPreset').addEventListener('change',event=>{const preset=B.PRESETS.find(item=>item.id===event.target.value);if(preset)resizeCanvas(preset.width,preset.height);});
    for(const id of ['#biWidth','#biHeight'])$(id).addEventListener('change',()=>resizeCanvas(Number($('#biWidth').value),Number($('#biHeight').value)));

    // Floating canvas zoom bar + wheel zoom
    $('#biZoomBar')?.addEventListener('click',event=>{
        const step=event.target.closest('[data-zoom-step]');if(step){stepZoom(Number(step.dataset.zoomStep));return;}
        const set=event.target.closest('[data-zoom-set]');if(set){setZoom(set.dataset.zoomSet);closeMenu($('#biZoomMenu'));}
    });
    stage.addEventListener('wheel',event=>{
        if(!(event.ctrlKey||event.metaKey)||state.presenting)return;
        event.preventDefault();
        const cur=scale(),factor=event.deltaY<0?1.1:0.9;
        setZoom(cur*factor);
    },{passive:false});
    stage.addEventListener('scroll',()=>requestAnimationFrame(()=>marker?.sync?.()),{passive:true});

    // Resizable right sidebar (280px..680px) persisted in localStorage
    const SIDE_W_KEY='ai_bi_side_width';
    function setSideWidth(px,{savePref=true,raf=false}={}){
        const max=Math.min(680,Math.max(320,Math.floor(window.innerWidth*0.55)));
        const width=Math.max(280,Math.min(max,Math.round(px)));
        document.documentElement.style.setProperty('--bi-side-w',width+'px');
        if(savePref)try{localStorage.setItem(SIDE_W_KEY,String(width));}catch(_){}
        if(raf)requestAnimationFrame(layoutCanvas);else layoutCanvas();
    }
    try{const savedW=Number(localStorage.getItem(SIDE_W_KEY));if(Number.isFinite(savedW)&&savedW>=280)document.documentElement.style.setProperty('--bi-side-w',savedW+'px');}catch(_){}
    const resizer=$('#biSideResizer');
    if(resizer){
        let sDrag=null;
        resizer.addEventListener('pointerdown',event=>{
            if(event.button!==0||state.presenting)return;
            sDrag={x:event.clientX,w:side.getBoundingClientRect().width,id:event.pointerId};
            resizer.classList.add('is-resizing');
            document.body.classList.add('bi-resizing-side');
            resizer.setPointerCapture?.(event.pointerId);
            event.preventDefault();
        });
        window.addEventListener('pointermove',event=>{if(!sDrag)return;setSideWidth(sDrag.w+(sDrag.x-event.clientX),{savePref:false,raf:true});});
        window.addEventListener('pointerup',()=>{
            if(!sDrag)return;
            setSideWidth(side.getBoundingClientRect().width,{savePref:true});
            sDrag=null;resizer.classList.remove('is-resizing');document.body.classList.remove('bi-resizing-side');
        });
        window.addEventListener('pointercancel',()=>{if(!sDrag)return;sDrag=null;resizer.classList.remove('is-resizing');document.body.classList.remove('bi-resizing-side');});
        resizer.addEventListener('dblclick',()=>setSideWidth(360,{savePref:true}));
        resizer.addEventListener('keydown',event=>{
            if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
            event.preventDefault();
            const delta=event.key==='ArrowLeft'?(event.shiftKey?40:16):(event.shiftKey?-40:-16);
            setSideWidth(side.getBoundingClientRect().width+delta,{savePref:true});
        });
    }

    let resizeTimer=0;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(layoutCanvas,80);});
    document.addEventListener('click',event=>document.querySelectorAll('.bi-menu[open]').forEach(menu=>{if(!menu.contains(event.target))closeMenu(menu);}));
    document.addEventListener('keydown',event=>{
        const editing=event.target.closest?.('input,textarea,select,[contenteditable]');
        if(event.key==='Escape'&&document.querySelector('.bi-menu[open]')){closeAllMenus();return;}
        if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){event.preventDefault();save();}
        else if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'&&event.shiftKey&&!editing){event.preventDefault();redo();}
        else if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='y'&&!editing){event.preventDefault();redo();}
        else if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'&&!editing){event.preventDefault();undo();}
        else if((event.metaKey||event.ctrlKey)&&(event.key==='='||event.key==='+'||event.key==='-'||event.key==='0'||event.key==='1')&&!editing){
            event.preventDefault();
            if(event.key==='0')setZoom('fit');
            else if(event.key==='1')setZoom(1);
            else stepZoom(event.key==='-'?-1:1);
        }
        else if(event.key==='Escape'&&state.presenting)present(false);
        else if(event.key==='Escape'&&!editing&&state.selected&&!marker?.active()){state.selected=null;state.focus=null;paint();}
        else if(event.key.startsWith('Arrow')&&!editing&&state.selected&&!state.presenting){
            // Nudge by the grid (Shift: five steps); kept on the canvas.
            const entry=item(state.selected);if(!entry)return;event.preventDefault();
            const step=B.GRID*(event.shiftKey?5:1),size=state.board.canvas,dx={ArrowLeft:-step,ArrowRight:step}[event.key]||0,dy={ArrowUp:-step,ArrowDown:step}[event.key]||0;
            if(!nudging){checkpoint();nudging=true;}clearTimeout(nudgeTimer);nudgeTimer=setTimeout(()=>{nudging=false;},600);
            entry.x=Math.max(0,Math.min(size.width-entry.w,entry.x+dx));entry.y=Math.max(0,Math.min(size.height-entry.h,entry.y+dy));
            const node=canvasNode.querySelector(`[data-cell="${CSS.escape(entry.id)}"]`);if(node){node.style.left=entry.x+'px';node.style.top=entry.y+'px';}
            marker?.sync?.();
            const pos=side.querySelector('.bi-adv .bi-pos');if(pos)pos.textContent=`${entry.x}, ${entry.y} · ${entry.w}×${entry.h}　${t('方向键微调位置','Arrow keys nudge')}`;status('');
        }
        else if((event.key==='Delete'||event.key==='Backspace')&&!editing&&state.selected){checkpoint();const removed=state.selected;state.board.items=state.board.items.filter(entry=>entry.id!==removed);state.board.marks=(state.board.marks||[]).filter(m=>m.cellId!==removed);marker?.load?.(state.board.marks,{silent:true});state.selected=null;state.focus=null;paint();}
    });
    let nudging=false,nudgeTimer=0;
    if(window.parent!==window){
        // The home shell confirms navigation before replacing the iframe.
        window.__dhIsDirty=dirty;
        window.__dhConfirmLeave=confirmDiscard;
    }else{
        window.addEventListener('beforeunload',event=>{if(dirty()){event.preventDefault();event.returnValue='';}});
    }
    window.addEventListener('pagehide',resetGeneration);
    window.addEventListener('pageshow',event=>{if(event.persisted)paint();});

    // Present: only the canvas, fitted to the screen (full screen when the browser allows it).
    function present(on){
        state.presenting=on;document.body.classList.toggle('bi-presenting',on);marker?.set(false);marker?.setVisible?.(!on);
        if(on){state.selected=null;document.documentElement.requestFullscreen?.().catch(()=>{});}
        else if(document.fullscreenElement)document.exitFullscreen?.().catch(()=>{});
        paint();
    }
    document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&state.presenting)present(false);else layoutCanvas();});

    // Export: one HTML file with the board as static content (charts become SVG).
    async function exportHtml(){
        status(t('正在导出…','Exporting…'));
        try{
            const holder=document.createElement('div');holder.style.cssText='position:absolute;left:-100000px;top:0';
            const size=state.board.canvas,dark=Boolean(B.isDarkColor?.(size.background));
            holder.innerHTML=`<div class="bi-canvas is-clean${dark?' is-dark':''}" style="position:relative;transform:none;width:${size.width}px;height:${size.height}px;background:${size.background}">${state.board.items.filter(entry=>entry.output?.html&&!entry.output.error).map(entry=>`<div class="bi-item${entry.frame===false?' is-frameless':''}" data-cell="${esc(entry.id)}" style="left:${entry.x}px;top:${entry.y}px;width:${entry.w}px;height:${entry.h}px"><div class="bi-item-body air-output" data-zoom="${B.scaleOf(entry,size)}" style="zoom:${B.scaleOf(entry,size)}">${entry.output.html}</div></div>`).join('')}</div>`;
            document.body.append(holder);fitBodies(holder);
            window.AiReportWidgets.freeze(holder,(cellId,widgetId)=>item(cellId)?.output?.widgets?.find(widget=>widget.id===widgetId),{palette:palette(),dark});
            const css=(await Promise.all([...document.querySelectorAll('link[rel=stylesheet][href*="ai-report.css"],link[rel=stylesheet][href*="ai-bi.css"]')].map(link=>fetch(link.href).then(response=>response.text()).catch(()=>'')))).join('\n');
            const vars=palette().map((color,index)=>`--kit-c${index}:${color}`).join(';');
            const markup=holder.innerHTML;holder.remove();
            const html=`<!doctype html><html lang="${lang()==='en'?'en':'zh-CN'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(state.board.name)}</title><style>${css}\nbody{margin:0;background:${dark?'#040a14':'#e9edf2'};display:flex;justify-content:center;padding:24px}.bi-canvas{${vars};--air-accent:${palette()[0]}}</style></head><body>${markup}</body></html>`;
            const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));link.download=`${state.board.name.replace(/[\\/:*?"<>|]/g,'_')}-${month()}.html`;document.body.append(link);link.click();setTimeout(()=>{URL.revokeObjectURL(link.href);link.remove();},1000);
            status(t('已导出','Exported'));
        }catch(error){status(t('导出失败：','Export failed: ')+error.message);}
    }

    // ── Start: the most recent board, or a fresh one ─────────────────────────────────────────────────────────
    (async()=>{
        await loadBoards();
        const wanted=new URLSearchParams(location.search).get('board');
        const first=wanted&&state.boards.find(entry=>entry.id===wanted)?wanted:state.boards[0]?.id;
        if(first){try{adopt(await API.get('/api/ai-bi/boards/'+encodeURIComponent(first)));refreshMissing();return;}catch(_){/* fall through to a new board */}}
        adopt({name:t('未命名看板','Untitled board'),month:previousMonth(),canvas:{width:1920,height:1080}});
    })();
    window.AiBiApp={state,send,save};
})();
