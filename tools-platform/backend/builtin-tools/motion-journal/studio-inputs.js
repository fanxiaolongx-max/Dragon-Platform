// Detailed set tables stay compact. Tapping a number opens a single-purpose editor.
(() => {
    const fieldKeys={sRpe:'rpe',sDur:'minutes',sWhoop:'strain',tCardioMin:'minutes',tmWork:'seconds',tmRest:'seconds',tmRounds:'rounds'};
    const labels={reps:['次数','Reps'],kg:['训练重量 · kg','Load · kg'],mv:['平均速度 · m/s','Mean velocity · m/s'],vloss:['速度损失 · %','Velocity loss · %'],rpe:['主观强度 · RPE','Effort · RPE']};
    function keyFor(input){
        if(fieldKeys[input.id])return fieldKeys[input.id];
        const action=input.getAttribute('oninput') || input.getAttribute('onchange') || '';
        const metric=action.match(/'(weight|reps|mv|vloss|rpe)'/);
        if(metric)return metric[1]==='weight'?'kg':metric[1];
        if(action.includes("'hr_max'"))return 'pulse';
        if(action.includes("'c2_2k_pace_sec'"))return 'seconds';
        if(action.includes("'max_hang_20mm_pct_bw'"))return 'percent';
        return action.includes("'bw'")?'weight':'kg';
    }
    window.enhanceSettlement = () => {
        for(const [id,key] of [['sRpe','rpe'],['sDur','minutes']]){
            const field=document.getElementById(id), name=field.parentElement.querySelector('label')?.textContent || id;
            if(!field.dataset.inlineMotion) {
                field.dataset.inlineMotion='1';
                field.after(MotionInput.decorate(field,key,name));
            }
            field.dispatchEvent(new Event('input',{bubbles:true}));
        }
    };
    const editable=input=>input?.matches?.('input[type=number]') && !input.closest('.motion-number-sheet') && !input.dataset.inlineMotion && !input.disabled && !input.readOnly;
    document.addEventListener('pointerdown',event=>{if(editable(event.target) && event.pointerType==='touch')event.preventDefault();},true);
    document.addEventListener('click',event=>{
        const source=event.target;if(!editable(source))return;
        event.preventDefault();event.stopPropagation();
        const key=keyFor(source), english=document.documentElement.lang.startsWith('en');
        const name=source.closest('.field,.metric-box,.planner-pr-box')?.querySelector('label,.metric-label')?.textContent.trim() || labels[key]?.[english?1:0] || (english?'Value':'数值');
        const previous=source.dataset.previous==null || source.dataset.previous===''?null:
            {value:Number(source.dataset.previous),label:english?'Previous set':'上一组'};
        const sheet=document.createElement('dialog');sheet.className='motion-number-sheet';sheet.setAttribute('aria-label',name);
        const head=document.createElement('header'), title=document.createElement('strong');title.textContent=name;head.append(title);
        const exact=document.createElement('input');exact.type='number';exact.inputMode='decimal';exact.min=source.min;exact.max=source.max;exact.step=source.step || '1';exact.value=source.value;exact.required=source.required;exact.setAttribute('aria-label',name);
        const footer=document.createElement('footer');
        const cancel=document.createElement('button'), apply=document.createElement('button');
        cancel.className='btn';cancel.textContent=english?'Cancel':'取消';cancel.onclick=()=>sheet.close();
        apply.className='btn btn-primary';apply.textContent=english?'Apply':'采用';apply.autofocus=true;
        apply.onclick=()=>{
            if(!exact.reportValidity())return;
            source.value=exact.value;
            source.dispatchEvent(new Event('input',{bubbles:true}));
            source.dispatchEvent(new Event('change',{bubbles:true}));sheet.close();
        };
        footer.append(cancel,apply);
        sheet.append(head,exact,MotionInput.decorate(exact,key,name,previous),footer);
        sheet.onclose=()=>sheet.remove();document.body.append(sheet);sheet.showModal();
    },true);
})();
