const FocusPlan = (() => {
  const groups = {
    climb: [
      ['coord','动态协调','Dynamic coordination','在熟悉的低难度协调动作上，观察起跳、触点与落地的时序。','On an easy coordination move, observe takeoff, contact and landing timing.','练低位单步协调，先稳定落地，再增加动作连续性。','Practice a low single move with controlled landings before linking moves.','4 次低位尝试，每次充分休息','4 low attempts with full rests'],
      ['feet','脚法','Footwork','在熟悉的低难度路线观察落脚是否准确、安静，是否需要反复挪脚。','On a familiar easy route, watch for quiet, precise placements without readjustments.','练静音脚和一次落点，视线留在脚点直到踩稳。','Practice silent feet and one-touch placement. Watch the foothold until settled.','2 条低难度路线，逐脚记录重踩次数','2 easy routes. Count foot readjustments.'],
      ['sloper','拍包（圆包点）','Sloper control','用大脚点和熟悉的圆包点，观察重心变化后能否稳定保持开放式抓握。','With good footholds and a familiar sloper, check whether the open grip stays stable as you shift.','保持脚部承重，试不同髋位和拉力方向。','Keep weight on the feet and experiment with hip position and pull direction.','3 次有脚支撑的重心转移','3 supported weight shifts'],
      ['crimp','Crimp（小边点）','Crimp control','在双脚承重的简单路线上，观察轻握小边点时是否失控、滑脱或被迫改用全扣。','On easy moves with good feet, watch for slips or a forced switch to a full crimp.','先改善脚部卸载和半扣控制，指部疼痛时停止。','Use the feet to unload and practice controlled half-crimp positions. Stop for finger pain.','3 次轻负荷脚撑练习，避免追加极限挂板','3 light, foot-supported attempts. Skip max hanging.']
    ],
    deadlift: [
      ['start','离地启动','Off the floor','侧面录像。观察杠离地前能否建立张力、髋是否抢先上升。','Film from the side. Check pre-tension and whether hips shoot up before the bar leaves the floor.','每次重新摆位，先拉紧杠，再推地。','Reset every rep. Take the slack out of the bar before pushing the floor away.','用熟悉的轻重量做 2 组 × 3 次，每次完全落地','2 × 3 at a familiar light load with full resets'],
      ['knee','过膝衔接','Past the knee','侧面录像。看杠过膝时是否远离身体或出现明显停顿。','Film from the side. Watch for the bar drifting away or stalling at the knee.','轻重量练膝下短暂停，保持杠贴近再完成伸髋。','Use a light below-knee pause, keep the bar close, then finish hip extension.','用轻重量做 2 组 × 3 次，不追求速度纪录','2 × 3 at a light load. Focus on the path.'],
      ['lock','顶部锁定','Lockout','观察握力和起始轨迹稳定的情况下，膝上到站直是否反复停滞或后仰。','With stable grip and a consistent bar path, check for a stall above the knee or leaning back at the top.','练髋膝自然伸直，避免靠腰部后仰完成。','Finish by extending hips and knees without leaning back.','轻重量做 2 组 × 3 次，每次站直稳定一拍','2 × 3 at a light load with a stable top position']
    ]
  };
  const storageKey='apex_focus_plans';
  const ui=()=>document.getElementById('focusPlan');
  const read=()=>{try{return JSON.parse(studioStorage.getItem(storageKey))||{};}catch{return {};}};
  const text=(row,i)=>t(row[i],row[i+1]);
  const custom=['custom','自定义弱点','Custom weakness','','','一次只练一个观察点，保持其他条件一致。','Practice one observable cue at a time under consistent conditions.','低难度完成 2–3 次，记录是否改善。','Do 2–3 easy attempts and record the result.'];
  let group='climb', draft=null;
  function render(){
    const box=ui();
    const note=box.querySelector('textarea')?.value || '';
    const values=Object.fromEntries([...box.querySelectorAll('[data-score]')].map(x=>[x.dataset.score,x.value]));
    const date=box.querySelector('input[type=date]')?.value || APP.mesocycle?.weeks?.[APP.activeWeekIdx]?.start_date || '';
    box.innerHTML=`
      <h2>${t('专项弱点突破','Target a weak point')}</h2>
      <div class="focus-options">
        <label>${t('训练项目','Discipline')}<select id="focusGroup"><option value="climb">${t('攀岩','Climbing')}</option><option value="deadlift">${t('VBT · 硬拉','VBT · Deadlift')}</option></select></label>
        <label>${t('直接选择弱点（可选）','Choose a weak point (optional)')}<select id="focusManual"><option value="">${t('按评估推荐','Use assessment')}</option>${[...groups[group],custom].map(row=>`<option value="${row[0]}">${text(row,1)}</option>`).join('')}</select></label>
      </div>
      <p>${t('同条件做 3 次。0 次稳定为 0 分，1–2 次为 1 分，3 次为 2 分。可跳过未评估的项目。','Use three comparable attempts. Score 0 for none controlled, 1 for one or two, and 2 for all three. Skip untested items.')}</p>
      <div class="focus-checks">${groups[group].map(row=>`<label><b>${text(row,1)}</b><span>${text(row,3)}</span><select data-score="${row[0]}" aria-label="${text(row,1)}"><option value="">${t('未评估','Untested')}</option><option value="0">0</option><option value="1">1</option><option value="2">2</option></select></label>`).join('')}</div>
      <label>${t('我的观察（自定义弱点时填写）','My observations (required for a custom weak point)')}<textarea maxlength="160" rows="2"></textarea></label>
      <div class="focus-actions"><button type="button" class="btn btn-primary" id="focusSuggest">${t('查看建议','Get a recommendation')}</button>
      <label>${t('练习日期','Practice date')}<input type="date" id="focusDate"></label></div>
      <div id="focusResult" role="status"></div>`;
    box.querySelector('#focusGroup').value=group;
    box.querySelector('#focusManual').value=draft?.manual || '';
    box.querySelector('textarea').value=note;
    box.querySelector('#focusDate').value=date;
    for(const el of box.querySelectorAll('[data-score]'))el.value=values[el.dataset.score]||'';
    if(draft)showDraft();
  }
  function suggest(){
    const box=ui(),manual=box.querySelector('#focusManual').value,note=box.querySelector('textarea').value.trim();
    const scored=[...box.querySelectorAll('[data-score]')].filter(x=>x.value!=='').sort((a,b)=>Number(a.value)-Number(b.value));
    const low=scored.filter(x=>x.value===scored[0]?.value && x.value!=='2');
    draft=null;
    const row=[...groups[group],custom].find(r=>r[0]===(manual || (low.length===1?low[0].dataset.score:'')));
    if(!row || (row===custom && !note)){
      box.querySelector('#focusResult').textContent=row===custom?t('请填写你观察到的弱点。','Describe the weak point.'):low.length>1?t('有多个项目并列，请直接选择本次主攻项。','Several items tied. Choose one focus for this session.'):t('请选择弱点，或先评出一项需要改善的动作。','Choose a weak point or score a movement that needs work.');
      return;
    }
    draft={key:row[0],manual,note};
    showDraft();
  }
  function showDraft(){
    const row=[...groups[group],custom].find(r=>r[0]===draft.key);
    const title=draft.key==='custom'?draft.note:text(row,1);
    ui().querySelector('#focusResult').innerHTML=`<div class="focus-result"><h3>${teachingEscape(title)}</h3><p>${text(row,5)}</p><p><strong>${text(row,7)}</strong></p><p>${t('练完后用相同条件复测 3 次，对比稳定完成的次数。','Retest three times under the same conditions and compare controlled attempts.')}</p><button type="button" id="focusSave" class="btn">${t('加入课表','Add to schedule')}</button></div>`;
  }
  function save(){
    const date=ui().querySelector('#focusDate').value;
    if(!date || !APP.mesocycle?.weeks?.some(w=>w.days.some(d=>d.date===date))){
      ui().querySelector('#focusResult').insertAdjacentHTML('beforeend',`<p>${t('请选择当前周期内的练习日期。','Choose a date within the active cycle.')}</p>`);
      return;
    }
    studioStorage.setItem(storageKey,JSON.stringify({...read(),[date]:{group,key:draft.key,note:draft.note}}));
    renderSchedule();
    ui().querySelector('#focusSave').textContent=t('已加入课表','Added to schedule');
  }
  function renderWeek(wk){
    const plans=read();
    const items=wk.days.flatMap(d=>{
      const plan=plans[d.date];
      const row=plan && [...(groups[plan.group]||[]),custom].find(r=>r[0]===plan.key);
      return row?[{date:d.date,title:row===custom?plan.note:text(row,1),task:text(row,7),note:row===custom?'':plan.note}]:[];
    });
    const target=document.getElementById('focusWeek');
    target.hidden=!items.length;
    target.innerHTML=items.length?`<h2>${t('本周专项突破','Weekly focus')}</h2>`+items.map(item=>`<article><h3>${item.date.slice(5)} · ${teachingEscape(item.title)}</h3><p>${item.task}</p>${item.note?`<p>${teachingEscape(item.note)}</p>`:''}<button type="button" class="btn" data-remove-focus="${item.date}">${t('移除此专项','Remove focus')}</button></article>`).join(''):'';
  }
  ui().addEventListener('change',event=>{
    if(event.target.id==='focusGroup'){group=event.target.value;draft=null;render();}
    else if(event.target.id!=='focusDate'){draft=null;ui().querySelector('#focusResult').textContent='';}
  });
  ui().addEventListener('click',event=>{
    if(event.target.id==='focusSuggest')suggest();
    if(event.target.id==='focusSave' && draft)save();
  });
  document.getElementById('focusWeek').addEventListener('click',event=>{
    const date=event.target.dataset.removeFocus;
    if(!date)return;
    const plans=read();delete plans[date];studioStorage.setItem(storageKey,JSON.stringify(plans));renderSchedule();
  });
  return {render,renderWeek};
})();
