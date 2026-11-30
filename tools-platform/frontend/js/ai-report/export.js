/* Exports: standalone HTML (styles and logo inlined), browser print / PDF, and Outlook MSG via the existing endpoint. */
(function(){
    'use strict';
    const safeName=value=>String(value||'AI 月报').replace(/[\\/:*?"<>|]+/g,'_').slice(0,120);
    async function dataUrl(url){
        if(!url||url.startsWith('data:'))return url||'';
        const response=await fetch(url);if(!response.ok)return '';
        const blob=await response.blob();
        return new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>resolve('');reader.readAsDataURL(blob);});
    }
    // The page's script tags carry content-versioned URLs; fetching those avoids stale browser or CDN copies.
    const versioned=url=>document.querySelector(`script[src^="${url}"]`)?.getAttribute('src')||url;
    const scriptText=url=>fetch(versioned(url),{cache:'no-cache'}).then(response=>{if(!response.ok)throw new Error('Cannot load '+url);return response.text();});
    const inlineScript=text=>`<script>${text.replace(/<\/script/gi,'<\\/script')}<\/script>`;
    // Interactive exports (HTML file) keep live charts and tables by embedding the trusted renderer and ECharts;
    // static exports (mail) freeze widgets into SVG and full tables so nothing depends on scripts.
    async function standalone(doc,{lang,t,interactive=false}){
        await AiReportInteractive.flush();
        const [css,logoSrc]=await Promise.all([fetch('/css/ai-report.css').then(response=>response.text()),dataUrl(doc.template.logo).catch(()=>'')]);
        // Laid out off-screen so slot sizes and chart heights can be measured like on the page.
        const holder=document.createElement('article');holder.className='air-report is-preview';holder.style.cssText=`position:absolute;left:-100000px;top:0;width:${document.getElementById('airReport')?.getBoundingClientRect().width||1280}px`;holder.setAttribute('style',holder.style.cssText+';'+AiReportView.themeStyle(doc.style?.theme));const frame=AiReportView.frameOf(doc.style?.theme);Object.assign(holder.dataset,frame);
        holder.innerHTML=AiReportView.report(doc,{mode:'export',lang,t,month:doc.reportMonth,logoSrc});document.body.append(holder);
        AiReportLayout.apply(holder,cellId=>AiReportModel.findCell(doc,cellId)?.cell?.layout);AiReportLayout.fitRows(holder);
        const widgets={};for(const cell of AiReportModel.cells(doc))if(cell.output?.widgets?.length)widgets[cell.id]=cell.output.widgets;
        const lookup=(cellId,widgetId)=>(widgets[cellId]||[]).find(item=>item.id===widgetId),palette=AiReportWidgets.paletteOf(doc.style?.theme);
        let scripts='';
        if(interactive&&Object.keys(widgets).length){
            const [echarts,kit,renderer,executable,elementEditor]=await Promise.all(['/js/vendor/echarts.min.js','/js/ai-report/render-kit.js','/js/ai-report/widgets.js','/js/ai-report/interactive.js','/js/ai-report/element-editor.js'].map(scriptText));
            const data=JSON.stringify({widgets,palette}).replace(/</g,'\\u003c');
            scripts=[echarts,kit,elementEditor,executable,renderer].map(inlineScript).join('')+inlineScript(`AiReportInteractive.useLibrary(${JSON.stringify(echarts).replace(/</g,'\\u003c')});(function(){var d=${data};AiReportWidgets.hydrate(document.querySelector('.air-report'),function(c,w){return (d.widgets[c]||[]).filter(function(x){return x.id===w;})[0];},{palette:d.palette});})();`);
        }else AiReportWidgets.freeze(holder,lookup,{palette});
        AiReportLayout.drawDividers(holder);
        const markup=holder.innerHTML;holder.remove();
        return `<!doctype html><html lang="${lang==='en'?'en':'zh-CN'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${AiReportView.esc(doc.name)}</title><style>${css}</style></head><body class="air-export"><article class="air-report is-preview" data-frame="${frame.frame}" data-dividers="${frame.dividers}" data-panels="${frame.panels}" style="${AiReportView.esc(AiReportView.themeStyle(doc.style?.theme))}">${markup}</article>${scripts}</body></html>`;
    }
    function download(name,blob){const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=name;document.body.append(link);link.click();setTimeout(()=>{URL.revokeObjectURL(link.href);link.remove();},1000);}
    async function html(doc,options){download(safeName(doc.name)+'-'+doc.reportMonth+'.html',new Blob([await standalone(doc,{...options,interactive:true})],{type:'text/html;charset=utf-8'}));}
    async function msg(doc,options){
        const body=await standalone(doc,options),text=new DOMParser().parseFromString(body,'text/html').body.innerText.slice(0,200000);
        const response=await fetch('/api/report-msg/export',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({subject:(doc.name+' '+doc.reportMonth).slice(0,200),html:body,text})});
        if(!response.ok){let message='MSG export failed';try{message=(await response.json()).message||message;}catch(_){}throw new Error(message);}
        download(safeName(doc.name)+'-'+doc.reportMonth+'.msg',await response.blob());
    }
    async function skill(current,options){
        await AiReportInteractive.flush();
        const doc=structuredClone(current);
        const zip=new JSZip();
        const root=zip.folder('operations-monthly-report');
        const preview=await standalone(doc,{...options,interactive:true});
        root.file('assets/report.html',preview);
        const logo=new DOMParser().parseFromString(preview,'text/html').querySelector('img.air-logo')?.getAttribute('src');
        if(logo?.startsWith('data:image/')){
            const match=logo.match(/^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,(.*)$/s);
            if(match){
                const extension=match[1]==='svg+xml'?'svg':match[1];
                doc.template.logo='assets/logo.'+extension;
                root.file(doc.template.logo,match[2],{base64:true});
            }
        }
        root.file('references/report.json',JSON.stringify(doc,null,2));
        root.file('references/render-kit.js',await scriptText('/js/ai-report/render-kit.js'));
        root.file('SKILL.md',`---
name: operations-monthly-report
description: 根据月报提示词、指标结果和版式生成或修改网络保障与交付运维月报。适用于复现示例、替换月份和运营商数据、制作含图表的独立 HTML 月报。
---

# 生成交付与运维月报

1. 打开 assets/report.html 查看本次导出时的完整效果。读取 references/report.json，保留 reportMonth、章节与格子顺序、双语标题、版面比例和主题。直接复现本期时可复制 HTML，然后离线打开核对。
2. 读取 style.prompt、style.themePrompt、template.fields 和 template.images。按当前字段提示词填写封面、报告目标和页脚。各对象的 chat 保存编辑过程，以当前生效的提示词为准。
3. 逐章读取 cells。prompt 描述指标与展示要求，recipePrompt 对应已编译规则，abbreviation 指定简称。recipe.sources 标明指标或表格的匹配条件、工作表与月份偏移。先核对用户提供的数据月份、列名和单位。
4. 复现本期时从各格 output.result、widgets、html、narrative 取已计算数据与图表。更换月份时，按 recipe.compute 的口径重算，再依据 recipe.render 与 references/render-kit.js 排版。原始业务库独立于本包。缺少新月份输入时标注缺数，保留空值与真实零的区别。
5. 按 recipe.narrative.prompt 写每格总结，最后汇总异常与未达标项，更新导航锚点和报告月份。核对目标方向、运营商简称、图表与表格数值一致。交付可独立打开的 HTML，并保留修改后的结构化数据供下次更新。
`);
        download(safeName(doc.name)+'-'+doc.reportMonth+'-SKILL.zip',await zip.generateAsync({type:'blob',compression:'DEFLATE'}));
    }
    function print(){document.body.classList.add('air-printing');const done=()=>{document.body.classList.remove('air-printing');removeEventListener('afterprint',done);};addEventListener('afterprint',done);window.print();setTimeout(done,1500);}
    window.AiReportExport={standalone,html,msg,skill,print};
})();
