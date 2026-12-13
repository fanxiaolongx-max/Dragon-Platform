// Shared between the journal, the training studio, and its downloadable offline copy.
window.MotionInput = (() => {
    const specs = {
        fatigue:[0,10,1,[0,2,5,8,10]], fingerSoreness:[0,10,1,[0,2,5,8,10]],
        kg: [0,120,0.5,[0,10,20,40,60]], reps:[1,20,1,[5,8,10,12,15]],
        sleep:[0,12,0.1,[6,7,7.5,8,9]], minutes:[0,120,1,[15,30,45,60,90]],
        weight:[35,120,0.1,[]], rpe:[1,10,0.5,[5,6,7,8,9]],
        mv:[0,2,0.01,[0.3,0.5,0.75,1]], vloss:[0,50,1,[5,10,15,20]],
        seconds:[0,240,1,[15,30,45,60,90]], rounds:[1,20,1,[3,4,5,8]],
        strain:[0,21,0.1,[5,10,15,20]], pulse:[40,220,1,[]], percent:[0,200,5,[80,100,120,150]]
    };
    function decorate(input, key, label, previous) {
        const spec=specs[key] || specs.kg;
        const wrap=document.createElement('div');wrap.className='motion-control';
        const range=document.createElement('input');range.type='range';range.setAttribute('aria-label',label);
        const chips=document.createElement('div');chips.className='motion-chips';
        const limit=(value,a,b)=>Math.max(a,Math.min(b,value));
        const min=input.min===''?0:Number(input.min), max=input.max===''?Infinity:Number(input.max);
        range.step=input.step && input.step!=='any'?input.step:spec[2];
        const minStep=({kg:2.5,minutes:5,seconds:5,sleep:0.5}[key] || Number(range.step));
        function apply(value) {
            input.value=String(Number(limit(value,min,max).toFixed(3)));
            input.dispatchEvent(new Event('input',{bubbles:true}));
        }
        function addChip(text, fn) {
            const chip=document.createElement('button');chip.type='button';chip.textContent=text;
            chip.addEventListener('click',fn);chips.append(chip);return chip;
        }
        if(previous && Number.isFinite(previous.value)) addChip(previous.label+' '+previous.value,()=>apply(previous.value));
        for(const n of spec[3].filter(v=>v>=min && v<=max)) {
            const chip=addChip(String(n),()=>apply(n));chip.dataset.value=n;
        }
        const line=document.createElement('div');line.className='motion-track';
        for(const dir of [-1,1]){
            const b=document.createElement('button');b.type='button';b.textContent=dir<0?'−':'+';
            b.setAttribute('aria-label',label+' '+b.textContent+minStep);
            b.onclick=()=>apply(Number(input.value || range.value)+dir*minStep);
            if(dir===1)line.append(range);line.append(b);
        }
        let low=spec[0], high=spec[1];
        function sync(){
            const number=input.value===''?NaN:Number(input.value);
            if(Number.isFinite(number)){low=Math.min(low,number);high=Math.max(high,number);}
            range.min=Math.max(min,low);range.max=Math.min(max,high);
            range.value=Number.isFinite(number)?number:(previous?.value??(Number(range.min)+Number(range.max))/2);
            range.style.setProperty('--fill',((range.valueAsNumber-Number(range.min))/(Number(range.max)-Number(range.min)||1)*100)+'%');
            range.setAttribute('aria-valuetext',input.value || (document.documentElement.lang.startsWith('en')?'Unrecorded':'未记录'));
            wrap.classList.toggle('unset',input.value==='');
            for(const chip of chips.querySelectorAll('[data-value]'))chip.setAttribute('aria-pressed',String(Number(chip.dataset.value)===number));
        }
        range.oninput=()=>apply(range.valueAsNumber);input.addEventListener('input',sync);
        wrap.append(line,chips);sync();return wrap;
    }
    return {decorate};
})();
