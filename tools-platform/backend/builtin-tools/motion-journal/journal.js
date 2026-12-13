'use strict';
const $ = id => document.getElementById(id);
const en = () => /^en/i.test(localStorage.getItem('tools_lang') || localStorage.getItem('tools_language') || document.documentElement.lang);
const t = (zh, eng) => en() ? eng : zh;
const escapeText = text => String(text).replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
const dateKey = d => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
function offset(day, n) {
    const d = new Date(day+'T12:00:00');
    d.setDate(d.getDate()+n);
    return dateKey(d);
}
const weekday = day => new Date(day+'T12:00:00').toLocaleDateString(en()?'en-GB':'zh-CN',{weekday:'short'});
const empty = () => ({ sleep:null, weight:null, minutes:null, note:'', moves:[] });
const entry = () => records.get(day)?.entry || empty();
const countSets = data => data.moves.reduce((n,m) => n+m.sets.length,0);
const volume = data => data.moves.reduce((sum,m) => sum+m.sets.reduce((n,s) => n+s.kg*s.reps,0),0);
const filled = data => data && (data.moves.length || data.note || ['sleep','weight','minutes','fatigue','fingerSoreness'].some(k => data[k] != null));
const format = n => Number(n.toFixed(1)).toLocaleString(en()?'en-GB':'zh-CN');
const equipment = { barbell:['杠铃','Barbell'], dumbbell:['哑铃','Dumbbell'], bodyweight:['自重','Bodyweight'], cable:['绳索','Cable'], machine:['器械','Machine'], specialty:['专项','Specialty'] };
let catalog = [], byId = new Map(), records = new Map(), dates = [];
let day = dateKey(new Date()), tab = new URLSearchParams(location.search).get('view')==='recovery'?1:0, busy = false, generation = 0, deadline = 0;
function name(id) {
    const item = byId.get(id);
    return item ? t(item.name,item.en_name || item.name) : id;
}
function button(action,label,options='') {
    return `<button type="button" data-action="${action}" ${options}>${label}</button>`;
}
async function request(path, options) {
    const response = await fetch('/api/motion-journal'+path, { cache:'no-store', ...options });
    if (!response.ok) throw Object.assign(new Error(), {status:response.status});
    return response.json();
}
function notice(message) {
    const status = $('sheet').open ? $('sheetStatus') : $('status');
    status.textContent = message;
}
function labels() {
    $('studioShortcut').textContent=t('训练工作台 ↗','Training studio ↗');
    $('dateLabel').textContent=t('记录日期','Journal date');
    $('brand').textContent=document.title=t('体能手记','Motion Journal');
    $('weekLabel').textContent=t('训练日历','Training calendar');
    $('prev').ariaLabel=t('上一周','Previous week');
    $('next').ariaLabel=t('下一周','Next week');
    $('closeSheet').ariaLabel=t('关闭','Close');
    $('retry').textContent=t('重新载入','Reload');
}
let memberTier='basic', memberVisitDay='';
function memberLabels(){
    const premium=memberTier==='premium';
    document.documentElement.classList.toggle('premium-member',premium);
    $('memberBadge').textContent=premium?t('高级会员','Premium'):t('普通会员','Standard');
    $('memberTitle').textContent=t('选择会员方案','Choose a membership');
    $('basicTitle').textContent=t('普通会员','Standard');
    $('premiumTitle').textContent=t('高级会员','Premium');
    $('basicText').textContent=t('记录训练与恢复，查看动作教学，手动安排课表。','Log training and recovery, learn exercises and build your schedule manually.');
    $('premiumText').textContent=t('包含普通会员权益，解锁按可用日自动排课、训练负荷分析和专属配色。','Includes Standard, plus automatic weekly scheduling, load analytics and a premium theme.');
    $('premiumCoach').textContent=t('专属教练 Clark 一对一答疑','One-on-one Q&A with your dedicated coach, Clark');
    $('memberTerms').textContent=t('本次开通实付 ¥0，无需付款，不会自动续费。','Due today ¥0. No payment or automatic renewal.');
    $('memberSheet').querySelector('[data-tier=basic]').textContent=t('使用普通会员','Use Standard');
    $('memberSheet').querySelector('[data-tier=premium]').textContent=premium?t('继续使用高级会员','Keep Premium'):t('订阅高级会员','Activate Premium');
}
function showMembership(){
    memberLabels();$('memberError').textContent='';
    if(!$('memberSheet').open)$('memberSheet').showModal();
}
async function visitMembership(){
    const today=dateKey(new Date());
    if(memberVisitDay===today)return;
    memberVisitDay=today;
    try{
        const result=await request('/membership/visit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({day:today})});
        memberTier=result.tier;memberLabels();$('memberBadge').hidden=false;
        if(result.show || new URLSearchParams(location.search).has('membership'))showMembership();
    }catch{memberVisitDay='';$('memberBadge').hidden=false;memberLabels();}
}
$('memberBadge').onclick=showMembership;
$('memberSheet').onclick=async event=>{
    const tier=event.target.closest('[data-tier]')?.dataset.tier;
    if(!tier || $('memberSheet').inert)return;
    $('memberSheet').inert=true;
    try{
        const result=await request('/membership',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({tier})});
        memberTier=result.tier;memberLabels();$('memberSheet').close();
        if(new URLSearchParams(location.search).has('membership')){
            const url=new URL(location.href);url.searchParams.delete('membership');history.replaceState(null,'',url);
        }
    }catch{$('memberError').textContent=t('保存失败，请重试。','Could not save. Please retry.');}
    finally{$('memberSheet').inert=false;}
};
window.addEventListener('pageshow',e=>{if(e.persisted){memberVisitDay='';void visitMembership();}});
async function load(nextDay) {
    const version = ++generation;
    labels();
    $('date').value = nextDay;
    $('workspace').hidden = true;
    $('status').textContent = t('读取手记中…','Loading journal…');
    $('retry').hidden = true;
    const monday = offset(nextDay,-((new Date(nextDay+'T12:00:00').getDay()+6)%7));
    const week = Array.from({length:7},(_,i) => offset(monday,i));
    try {
        const [rows, items] = await Promise.all([request('?start='+monday+'&end='+week[6]), catalog.length ? catalog : fetch('exercises.json').then(r => {if(!r.ok) throw Error(); return r.json();})]);
        if (version !== generation) return;
        day=nextDay; dates=week; records=new Map(rows.map(r=>[r.day,r])); catalog=items; byId=new Map(items.map(e=>[e.id,e]));
        $('status').textContent=''; $('workspace').hidden=false; render();void visitMembership();
    } catch {
        if (version !== generation) return;
        $('status').textContent=t('无法读取手记，请检查登录状态、工具权限和网络。','Check your session, tool access and connection.');
        $('retry').hidden=false;
    }
}
async function save(nextEntry) {
    if (busy) return;
    const revision = records.get(day)?.revision || 0;
    busy=true; $('workspace').inert=true; $('sheet').inert=true; $('date').disabled=true;
    try {
        const result = await request('/'+day,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,entry:nextEntry})});
        records.set(day,{...records.get(day),day,revision:result.revision,entry:nextEntry});
        $('sheet').close(); render(); notice(t('已保存','Saved'));
    } catch (error) {
        if (error.status===409) {
            $('sheet').close(); await load(day);
            if (!$('workspace').hidden) notice(t('已载入其他页面的更新，请重新录入本次改动。','A newer entry was loaded. Please reapply your edit.'));
        } else if (error.status===428) notice(t('请允许此网站使用 Cookie，然后重新打开手记。','Allow cookies for this site and reopen the journal.'));
        else notice(t('保存失败，请检查连接后重试。','Could not save. Check your connection and retry.'));
    } finally { busy=false; $('workspace').inert=false; $('sheet').inert=false; $('date').disabled=false; }
}
function render() {
    const data=entry(), studio=records.get(day)?.studio, tabs=[t('训练','Training'),t('恢复','Recovery'),t('周回顾','Weekly review')];
    $('heroDate').textContent=day.replaceAll('-',' / ')+'  ·  '+weekday(day);
    $('heroTitle').textContent=day===dateKey(new Date()) ? t('今日训练','Today’s training') : t('训练手记','Training journal');
    $('metrics').innerHTML=[[data.moves.length,t('计划动作','Exercises')],[countSets(data)+(studio?.sets||0),t('完成组数','Sets logged')],[studio?(data.minutes||0)+studio.minutes:data.minutes??'—',t('训练分钟','Minutes')]].map(([v,l])=>`<div><strong>${v}</strong><span>${l}</span></div>`).join('');
    $('days').innerHTML=dates.map(d=>button('day',`<small>${weekday(d)}</small>${Number(d.slice(-2))}`,`data-day="${d}" aria-label="${d}" aria-pressed="${day===d}" class="${day===d?'selected':''} ${(records.get(d)?.studio || filled(records.get(d)?.entry))?'has':''}"`)).join('');
    $('tabs').innerHTML=tabs.map((label,i)=>button('tab',label,`class="tab ${i===tab?'active':''}" data-index="${i}" aria-pressed="${i===tab}"`)).join('');
    $('content').innerHTML=[training,recovery,review][tab](data); tick();
    const form=$('recoveryForm');
    if(form) {
        activateMeasures(form);
        request('/hints?day='+day).then(hints=>{if(form.isConnected && !form.contains(document.activeElement))activateMeasures(form,hints);}).catch(()=>{});
    }
}
function studioLinks() {
    const items = [
        ['schedule', t('周期课表','Schedule'), t('逐组实测与结算','Log sets & sessions')],
        ['planner', t('周期规划','Planner'), t('排班、减量与调课','Splits & deloads')],
        ['library', t('动作教学','Exercise guide'), t('3D、动图与替代','3D, GIFs & swaps')],
        ['recovery', t('恢复曲线','Recovery curves'), t('负荷与恢复间隔','Load & recovery')],
        ['analytics', t('训练分析','Analytics'), t('sRPE · VBT · RTS','sRPE · VBT · RTS')],
        ['tools', t('训练档案','Profile & tools'), t('PR、计时与同步','PRs, timers & sync')]
    ];
    return `<section class="panel"><h2>${t('训练工作台','Training studio')}</h2><div class="studio-links">${items.map(([tab,title,sub]) =>
        `<a href="studio.html?standalone=1&tab=${tab}"><b>${title}</b><small>${sub}</small></a>`).join('')}</div></section>`;
}
function training(data) {
    const moves=data.moves.map((move,i)=>`<article class="move"><h3><a class="exercise-guide" href="studio.html?standalone=1&tab=library&exercise=${encodeURIComponent(move.id)}">${escapeText(name(move.id))} ↗</a></h3>
    ${move.sets.map((s,j)=>`<div class="setrow"><span>${t('第 '+(j+1)+' 组','Set '+(j+1))}</span>${button('set',format(s.kg)+' kg × '+s.reps,`data-index="${i}" data-set="${j}"`)}</div>`).join('')}
    <div class="actions">${button('set',t('＋ 记一组','＋ Log set'),`data-index="${i}"`)}${move.sets.length>0 && move.sets.length<50 ? button('repeat',t('再记相同一组','Repeat last set'),`data-index="${i}"`):''}${button('remove',t('移除动作','Remove exercise'),`class="quiet" data-index="${i}"`)}</div></article>`).join('');
    return `<section class="panel"><div class="split"><h2>${t('动作清单','Workout plan')}</h2>${button('library',t('＋ 选动作','＋ Exercises'),'class="primary"')}</div>
    ${records.get(day)?.studio ? `<p class="sub">${t('工作台已结算','Studio sessions')} · ${records.get(day).studio.sessions} · ${records.get(day).studio.minutes} min</p>` : ''}
    ${moves || '<p class="sub">'+t('从动作库选出今天要练的动作，练完一组就记一组。','Choose exercises for this day, then log sets as you go.')+'</p>'}</section>
    <section class="panel"><div class="split"><h2>${t('组间休息','Rest timer')}</h2><output class="rest" id="clock"></output></div>
    <div class="actions">${[60,90,120].map(s=>button('timer',s+' s',`data-time="${s}"`)).join('')}${button('timer',t('停止','Stop'),'data-time="0"')}</div></section>${studioLinks()}`;
}
function numeric(key,label,value,min,max,step) {
    return `<div class="measure"><label>${label}<input type="number" inputmode="${step==='1'?'numeric':'decimal'}" name="${key}" min="${min}" max="${max}" step="${step}" value="${value??''}"></label></div>`;
}
function activateMeasures(form, hints={}) {
    form.querySelectorAll('.measure').forEach(box=>{
        const input=box.querySelector('input'), prev=hints[input.name];
        box.querySelector('.motion-control')?.remove();
        box.append(MotionInput.decorate(input,input.name,box.querySelector('label').textContent,
            prev && {value:prev.value,label:t('上次','Last')}));
    });
}
function recoveryHistory(){
    const series=[['sleep',t('睡眠 h','Sleep h')],['fatigue',t('疲劳 /10','Fatigue /10')],['fingerSoreness',t('指部 /10','Fingers /10')]];
    return `<section class="panel"><h2>${t('本周恢复记录','Recovery this week')}</h2><div class="recovery-scroll"><table class="recovery-week"><thead><tr><th></th>${dates.map(d=>`<th scope="col">${weekday(d)}<br>${d.slice(8)}</th>`).join('')}</tr></thead><tbody>${series.map(([key,label])=>`<tr><th scope="row">${label}</th>${dates.map(d=>{const value=records.get(d)?.entry?.[key];return `<td><button type="button" data-action="day" data-day="${d}" aria-label="${d} ${label}" class="${d===day?'chosen':''}">${value??'—'}</button></td>`;}).join('')}</tr>`).join('')}</tbody></table></div><small>${t('点日期列中的数值可回看当天。横线表示未记录。','Tap a value to open that day. A dash means unrecorded.')}</small></section>`;
}
function recovery(data) {
    return `<section class="panel"><h2>${t('身体与恢复','Body & recovery')}</h2><form id="recoveryForm"><div class="measure-group">
    ${numeric('sleep',t('睡眠时长 · 小时','Sleep · hours'),data.sleep,0,24,'0.1')}
    ${numeric('weight',t('体重 · kg','Body weight · kg'),data.weight,0,600,'0.1')}
    ${numeric('fatigue',t('整体疲劳 · 0–10','Fatigue · 0–10'),data.fatigue,0,10,'1')}
    ${numeric('fingerSoreness',t('手指酸痛 · 0–10','Finger soreness · 0–10'),data.fingerSoreness,0,10,'1')}
    ${numeric('minutes',t('训练时长 · 分钟','Training · minutes'),data.minutes,0,1440,'1')}</div>
    <label class="field">${t('体感笔记','Session notes')}<textarea rows="3" maxlength="500" name="note">${escapeText(data.note)}</textarea></label>
    <button class="primary">${t('保存记录','Save entry')}</button></form></section>${recoveryHistory()}`;
}
function review() {
    const week=dates.map(d=>records.get(d)?.entry || empty()), counts=week.map((d,i)=>countSets(d)+(records.get(dates[i])?.studio?.sets||0)), max=Math.max(1,...counts);
    const sleeps=week.map(d=>d.sleep).filter(n=>n!==null);
    const summary=[format(week.reduce((n,d,i)=>n+volume(d)+(records.get(dates[i])?.studio?.volume||0),0))+' kg '+t('总训练量','total volume'),(sleeps.length?format(sleeps.reduce((a,b)=>a+b,0)/sleeps.length):'—')+' h '+t('平均睡眠','average sleep')];
    return `<section class="panel"><h2>${t('本周完成组数','Sets this week')} · ${counts.reduce((a,b)=>a+b,0)}</h2><div class="bars">${counts.map((n,i)=>`<div class="bar">${n}<i style="height:${Math.round(n/max*72)}px"></i>${weekday(dates[i])}</div>`).join('')}</div><p class="sub summary">${summary.join('　·　')}</p></section>
    <section class="panel"><h2>${t('本周记录','Week entries')}</h2>${week.some((d,i)=>filled(d)||records.get(dates[i])?.studio)?week.map((d,i)=>(filled(d)||records.get(dates[i])?.studio)?`<div class="history">${dates[i]} · ${counts[i]} ${t('组','sets')}${button('openDay',t('查看','Open'),`data-day="${dates[i]}"`)}</div>`:'').join(''):'<p class="sub">'+t('这一周还没有记录。','No entries this week.')+'</p>'}</section>`;
}
function sheet(title,html) {
    $('sheetTitle').textContent=title; $('sheetContent').innerHTML=html+'<p id="sheetStatus" role="status"></p>';
    $('sheet').setAttribute('aria-labelledby','sheetTitle'); $('sheet').showModal();
}
function library() {
    sheet(t('动作库','Exercise library'),`<div class="filter"><input id="search" type="search" placeholder="${t('搜索动作','Search exercises')}" aria-label="${t('搜索动作','Search exercises')}"><select id="equipment" aria-label="${t('器械筛选','Equipment filter')}"><option value="">${t('全部器械','All equipment')}</option>${Object.entries(equipment).map(([id,l])=>`<option value="${id}">${t(...l)}</option>`).join('')}</select></div><p class="sub" id="matches"></p><div id="results"></div>`);
    let limit=25;
    function search(reset=true) {
        if(reset) limit=25;
        const q=$('search').value.trim().toLowerCase(), eq=$('equipment').value;
        const list=catalog.filter(e=>(!eq || e.equipment===eq) && (e.name+' '+e.en_name).toLowerCase().includes(q));
        $('matches').textContent=list.length+' '+t('个匹配动作','matching exercises');
        $('results').innerHTML=list.slice(0,limit).map(e=>button('add',escapeText(name(e.id))+'<small>'+t(...equipment[e.equipment])+'</small>',`class="result" data-id="${escapeText(e.id)}"`)).join('')+(list.length>limit?button('more',t('显示更多','Show more'),'id="more"'):'');
        if($('more')) $('more').onclick=()=>{limit+=25;search(false);};
    }
    $('search').oninput=()=>search(); $('equipment').onchange=()=>search(); search();
}
async function editSet(i,j) {
    const selectedDay=day, move=entry().moves[i];
    let previous=move.sets.at(-1), hintDay;
    if(j==null && !previous){
        try {const hint=await request('/hints?day='+day+'&exercise='+encodeURIComponent(move.id));previous=hint.set;hintDay=hint.day;} catch {}
        if(day!==selectedDay || tab!==0 || entry().moves[i]!==move || $('sheet').open) return;
    }
    const set=move.sets[j] || previous || {kg:0,reps:8};
    const source=j!=null?t('编辑已记录的一组','Editing a logged set'):previous?(hintDay?t('沿用上次记录 · ','Last session · ')+hintDay:t('沿用上一组','From your previous set')):t('起始值 · 保存后计入训练','Starting values · save to log');
    sheet(name(move.id),`<form id="setForm"><p class="measure-note">${source}</p><div class="measure-group">${numeric('kg',t('负重 · kg','Load · kg'),set.kg,0,1500,'0.1')}${numeric('reps',t('次数','Reps'),set.reps,1,999,'1')}</div><button class="primary">${t('保存这一组','Save set')}</button> ${j==null?'':button('deleteSet',t('删除这一组','Delete set'),`data-index="${i}" data-set="${j}"`)}</form>`);
    const form=$('setForm');activateMeasures(form);
    form.kg.required=form.reps.required=true;
    form.onsubmit=e=>{e.preventDefault();const data=structuredCopy();const sets=data.moves[i].sets;sets[j??sets.length]={kg:form.kg.valueAsNumber,reps:form.reps.valueAsNumber};save(data);};
}
function structuredCopy() { return JSON.parse(JSON.stringify(entry())); }
function tick() {
    const clock=$('clock'); if(!clock) return;
    const seconds=Math.max(0,Math.ceil((deadline-Date.now())/1000));
    clock.textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
}
document.addEventListener('click',e=>{
    const b=e.target.closest('[data-action]'); if(!b || busy) return;
    const action=b.dataset.action, i=Number(b.dataset.index);
    if(action==='tab'){tab=i;render();return;}
    if(action==='day'||action==='openDay'){day=b.dataset.day;$('date').value=day;if(action==='openDay')tab=0;render();return;}
    if(action==='timer'){deadline=Date.now()+Number(b.dataset.time)*1000;tick();return;}
    if(action==='library'){library();return;}
    const data=structuredCopy();
    if(action==='add'){
        if(data.moves.length>=50){notice(t('每天最多 50 个动作','Limit of 50 exercises per day'));return;}
        data.moves.push({id:b.dataset.id,sets:[]});save(data);
    }
    if(action==='repeat' && data.moves[i].sets.length<50){
        data.moves[i].sets.push({...data.moves[i].sets.at(-1)});save(data);return;
    }
    if(action==='set'){
        if(b.dataset.set===undefined && data.moves[i].sets.length>=50){notice(t('每个动作最多 50 组','Limit of 50 sets per exercise'));return;}
        editSet(i,b.dataset.set===undefined?null:Number(b.dataset.set));
    }
    if(action==='remove' && confirm(t('移除此动作及其所有组？','Remove this exercise and its sets?'))){data.moves.splice(i,1);save(data);}
    if(action==='deleteSet' && confirm(t('删除这一组？','Delete this set?'))){data.moves[i].sets.splice(Number(b.dataset.set),1);save(data);}
});
document.addEventListener('submit',e=>{
    if(e.target.id!=='recoveryForm') return;
    e.preventDefault();const form=e.target, data=structuredCopy();
    for(const key of ['sleep','weight','minutes','fatigue','fingerSoreness']) data[key]=form.elements[key].value===''?null:form.elements[key].valueAsNumber;
    data.note=form.note.value;save(data);
});
$('prev').onclick=()=>load(offset(day,-7));$('next').onclick=()=>load(offset(day,7));
$('date').onchange=()=>{if(/^\d{4}-\d\d-\d\d$/.test($('date').value))load($('date').value);else $('date').value=day;};
$('retry').onclick=()=>load($('date').value || day);
$('closeSheet').onclick=()=>$('sheet').close();
$('sheet').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
function refreshLanguage() {
    labels();memberLabels();
    if (!$('workspace').hidden) { $('sheet').close(); render(); }
}
window.addEventListener('tools:languagechange', refreshLanguage);
window.addEventListener('tools:custom-languagechange', refreshLanguage);
setInterval(tick,250);
load(day);
