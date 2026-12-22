/* Exports: standalone HTML (styles and logo inlined), browser print / PDF, and Outlook MSG via ReportMsgExport. */
(function(){
    'use strict';
    const safeName=value=>String(value||'AI 月报').replace(/[\\/:*?"<>|]+/g,'_').slice(0,120);
    const SVG_NS='http://www.w3.org/2000/svg';
    const SVG_STYLE_PROPS=['fill','stroke','stroke-width','stroke-dasharray','stroke-linecap','stroke-linejoin','opacity','fill-opacity','stroke-opacity','font-family','font-size','font-weight','font-style','text-anchor','dominant-baseline','letter-spacing','color'];
    const BAKE_PROPS=['color','background-color','font-family','font-size','font-weight','font-style','text-decoration','text-align','line-height','padding-top','padding-right','padding-bottom','padding-left','margin-top','margin-right','margin-bottom','margin-left','border-top','border-right','border-bottom','border-left','border-radius','vertical-align','white-space'];
    const ZERO_BORDER=/^0(?:px)?\s+(?:none|hidden)\b/i;

    async function dataUrl(url){
        if(!url||url.startsWith('data:'))return url||'';
        const response=await fetch(url);if(!response.ok)return '';
        const blob=await response.blob();
        return new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>resolve('');reader.readAsDataURL(blob);});
    }
    const emailColor=value=>{
        if(window.ReportMsgExport?.emailColor)return window.ReportMsgExport.emailColor(value);
        const rgb=String(value||'').match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
        return rgb?'#'+rgb.slice(1).map(c=>Math.round(Number(c)).toString(16).padStart(2,'0')).join(''):String(value||'');
    };
    const normalizeBorder=value=>String(value||'').replace(/(?:rgba?\([^)]+\)|color\([^)]+\))/gi,m=>emailColor(m)||'transparent');

    // Rasterize any image URL (especially data:image/svg+xml) into a crisp PNG data URL supported by Outlook CID embeds.
    function rasterizeDataUrl(src,width,height,{background='',scale=2}={}){
        return new Promise(resolve=>{
            if(!src){resolve('');return;}
            const img=new Image();
            img.crossOrigin='anonymous';
            img.onload=()=>{
                try{
                    const w=Math.max(1,Math.round(width||img.naturalWidth||img.width||200));
                    const h=Math.max(1,Math.round(height||img.naturalHeight||img.height||100));
                    const canvas=document.createElement('canvas');
                    canvas.width=Math.round(w*scale);
                    canvas.height=Math.round(h*scale);
                    const ctx=canvas.getContext('2d');
                    if(!ctx){resolve('');return;}
                    if(background){ctx.fillStyle=background;ctx.fillRect(0,0,canvas.width,canvas.height);}
                    ctx.scale(scale,scale);
                    ctx.drawImage(img,0,0,w,h);
                    resolve(canvas.toDataURL('image/png'));
                }catch(_){resolve('');}
            };
            img.onerror=()=>resolve('');
            img.src=src;
        });
    }

    function parseViewBox(svg){
        const raw=svg.getAttribute('viewBox')||'';
        const nums=raw.trim().split(/[\s,]+/).map(Number);
        if(nums.length===4&&nums[2]>0&&nums[3]>0)return {width:nums[2],height:nums[3]};
        const w=parseFloat(svg.getAttribute('width'))||0,h=parseFloat(svg.getAttribute('height'))||0;
        return {width:w>0?w:520,height:h>0?h:220};
    }

    async function svgElementToPng(svg){
        const rect=svg.getBoundingClientRect();
        const vb=parseViewBox(svg);
        const width=Math.max(16,Math.round(rect.width>2?rect.width:vb.width));
        const height=Math.max(12,Math.round(rect.height>2?rect.height:(vb.height*(width/vb.width))));
        const clone=svg.cloneNode(true);
        clone.setAttribute('xmlns',SVG_NS);
        clone.setAttribute('width',String(width));
        clone.setAttribute('height',String(height));
        if(!clone.getAttribute('viewBox'))clone.setAttribute('viewBox',`0 0 ${vb.width} ${vb.height}`);
        const origNodes=[svg,...svg.querySelectorAll('*')],cloneNodes=[clone,...clone.querySelectorAll('*')];
        for(let i=0;i<origNodes.length;i++){
            const cs=getComputedStyle(origNodes[i]),target=cloneNodes[i];
            if(!target?.style)continue;
            for(const prop of SVG_STYLE_PROPS){
                const val=cs.getPropertyValue(prop);
                if(!val||val==='normal')continue;
                if((prop==='fill'||prop==='stroke'||prop==='color')&&/(?:rgba?\(|color\()/i.test(val)){
                    const hex=emailColor(val);
                    if(hex)target.style.setProperty(prop,hex);
                }else if(val!=='none'||prop==='fill'||prop==='stroke'){
                    target.style.setProperty(prop,val);
                }
            }
        }
        const xml=new XMLSerializer().serializeToString(clone);
        const svgUrl='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(xml);
        const isSparkline=width<=240&&height<=56;
        const png=await rasterizeDataUrl(svgUrl,width,height,{background:isSparkline?'':'#ffffff',scale:2});
        return {png,width,height,isInline:isSparkline};
    }

    // The page's script tags carry content-versioned URLs; fetching those avoids stale browser or CDN copies.
    const versioned=url=>document.querySelector(`script[src^="${url}"]`)?.getAttribute('src')||url;
    const scriptText=url=>fetch(versioned(url),{cache:'no-cache'}).then(response=>{if(!response.ok)throw new Error('Cannot load '+url);return response.text();});
    const inlineScript=text=>`<script>${text.replace(/<\/script/gi,'<\\/script')}<\/script>`;

    // Interactive exports (HTML file) keep live charts and tables by embedding the trusted renderer and ECharts;
    // static exports freeze widgets into SVG and full tables so nothing depends on scripts.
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

    // Group measured child boxes into visual horizontal rows (top-to-bottom, left-to-right).
    function groupVisualRows(items){
        const sorted=[...items].sort((a,b)=>(Math.abs(a.rect.top-b.rect.top)<8?a.rect.left-b.rect.left:a.rect.top-b.rect.top));
        const rows=[];
        for(const item of sorted){
            const row=rows.find(candidate=>Math.abs(candidate.top-item.rect.top)<Math.max(8,Math.min(candidate.height,item.rect.height)*0.45));
            if(row){
                row.items.push(item);
                row.bottom=Math.max(row.bottom,item.rect.bottom);
            }else{
                rows.push({top:item.rect.top,bottom:item.rect.bottom,height:item.rect.height,items:[item]});
            }
        }
        rows.forEach(row=>row.items.sort((a,b)=>a.rect.left-b.rect.left));
        return rows;
    }

    function widthsAsPercentages(rects,containerWidth){
        const base=containerWidth>0?containerWidth:rects.reduce((sum,r)=>sum+Math.max(1,r.width),0);
        const raw=rects.map(r=>Math.max(4,(Math.max(1,r.width)/Math.max(1,base))*100));
        const total=raw.reduce((sum,v)=>sum+v,0)||100;
        const normalized=raw.map(v=>Math.round((v/total)*1000)/10);
        const diff=Math.round((100-normalized.reduce((sum,v)=>sum+v,0))*10)/10;
        if(normalized.length)normalized[normalized.length-1]=Math.max(4,Math.round((normalized[normalized.length-1]+diff)*10)/10);
        return normalized;
    }

    // Snapshot computed visual styles onto every element while original CSS rules & variables still apply.
    function bakeComputedStyles(root){
        const nodes=[root,...root.querySelectorAll('*')];
        const styles=nodes.map(node=>getComputedStyle(node));
        for(let i=0;i<nodes.length;i++){
            const node=nodes[i],cs=styles[i];
            if(!node.style||node.tagName==='IMG'||node.tagName==='BR'||node.tagName==='COL'||node.tagName==='COLGROUP')continue;
            for(const prop of BAKE_PROPS){
                let val=cs.getPropertyValue(prop);
                if(!val||val==='none'||val==='normal'||val==='rgba(0, 0, 0, 0)'||val==='transparent')continue;
                if(prop.startsWith('border-')&&ZERO_BORDER.test(val))continue;
                if((prop.startsWith('padding-')||prop.startsWith('margin-'))&&val==='0px')continue;
                if(prop==='border-radius'&&val==='0px')continue;
                if(prop==='color'||prop==='background-color'){
                    val=emailColor(val);
                    if(!val)continue;
                }else if(prop.startsWith('border-')&&/(?:rgba?\(|color\()/i.test(val)){
                    val=normalizeBorder(val);
                }
                if(!node.style.getPropertyValue(prop))node.style.setProperty(prop,val);
            }
        }
    }

    function createLayoutTable({marginTop='',marginBottom='',borderTop='',fixed=true}={}){
        const table=document.createElement('table');
        table.setAttribute('role','presentation');
        table.setAttribute('width','100%');
        table.setAttribute('cellpadding','0');
        table.setAttribute('cellspacing','0');
        table.setAttribute('border','0');
        table.style.width='100%';
        table.style.borderCollapse='collapse';
        if(fixed)table.style.tableLayout='fixed';
        if(marginTop)table.style.marginTop=marginTop;
        if(marginBottom)table.style.marginBottom=marginBottom;
        if(borderTop)table.style.borderTop=borderTop;
        return table;
    }

    // Convert 12-column .air-meta CSS grid into a clean Outlook-native bordered HTML table.
    function convertMetaToEmailTable(holder,lineColor,softBg,mutedColor){
        for(const meta of holder.querySelectorAll('.air-meta')){
            const items=[...meta.querySelectorAll(':scope > .air-meta-item')].map(el=>{
                const spanMatch=String(el.getAttribute('style')||'').match(/grid-column\s*:\s*span\s*(\d+)/i);
                const span=Math.max(1,Math.min(12,Number(spanMatch?.[1])||6));
                const b=el.querySelector(':scope > b'),s=el.querySelector(':scope > span');
                return {el,span,rect:el.getBoundingClientRect(),labelHtml:b?b.innerHTML:'',valueHtml:s?s.innerHTML:''};
            });
            if(!items.length)continue;
            const rows=groupVisualRows(items);
            const table=document.createElement('table');
            table.setAttribute('width','100%');
            table.setAttribute('cellpadding','0');
            table.setAttribute('cellspacing','0');
            table.setAttribute('border','0');
            table.style.cssText=`width:100%;border-collapse:collapse;margin-top:20px;border:1px solid ${lineColor};table-layout:fixed;text-align:left;`;
            const tbody=document.createElement('tbody');
            const totalUnits=24; // 2 units per grid column so label + value share a clean 24-unit grid
            for(const row of rows){
                const tr=document.createElement('tr');
                const rowSpanSum=row.items.reduce((sum,item)=>sum+item.span,0)||12;
                let usedUnits=0;
                row.items.forEach((item,idx)=>{
                    const itemUnits=idx===row.items.length-1
                        ?Math.max(2,totalUnits-usedUnits)
                        :Math.max(2,Math.round((item.span/rowSpanSum)*totalUnits));
                    usedUnits+=itemUnits;
                    // Keep label column width aligned across rows (2/24 ≈ 100px on 1200px report width).
                    const labelUnits=Math.min(2,Math.max(1,itemUnits-1));
                    const valueUnits=Math.max(1,itemUnits-labelUnits);
                    const tdLabel=document.createElement('td');
                    tdLabel.colSpan=labelUnits;
                    tdLabel.setAttribute('bgcolor',softBg);
                    tdLabel.setAttribute('valign','top');
                    tdLabel.style.cssText=`width:${Math.round((labelUnits/totalUnits)*1000)/10}%;padding:8px 10px;background-color:${softBg};color:${mutedColor};font-size:13px;font-weight:600;line-height:1.5;text-align:left;border:1px solid ${lineColor};vertical-align:top;`;
                    tdLabel.innerHTML=item.labelHtml;
                    const tdValue=document.createElement('td');
                    tdValue.colSpan=valueUnits;
                    tdValue.setAttribute('bgcolor','#ffffff');
                    tdValue.setAttribute('valign','top');
                    tdValue.style.cssText=`width:${Math.round((valueUnits/totalUnits)*1000)/10}%;padding:8px 10px;background-color:#ffffff;color:#22364b;font-size:13px;line-height:1.5;text-align:left;border:1px solid ${lineColor};vertical-align:top;`;
                    tdValue.innerHTML=item.valueHtml;
                    tr.append(tdLabel,tdValue);
                });
                tbody.append(tr);
            }
            table.append(tbody);
            meta.replaceWith(table);
        }
    }

    // Convert chapter .air-grid (12-column CSS grid + cell dividers) into Outlook-safe row tables.
    function convertGridsToEmailTables(holder,dividerStyle,dividerColor){
        const hasDividers=dividerStyle==='line'||dividerStyle==='dashed';
        const borderCss=hasDividers?`1px ${dividerStyle==='dashed'?'dashed':'solid'} ${dividerColor}`:'';
        for(const grid of holder.querySelectorAll('.air-grid')){
            grid.querySelectorAll(':scope > .air-divider').forEach(node=>node.remove());
            const gridRect=grid.getBoundingClientRect();
            const cells=[...grid.children]
                .filter(child=>child.matches('.air-cell'))
                .map(el=>({el,rect:el.getBoundingClientRect()}))
                .filter(item=>item.rect.width>0&&item.rect.height>0);
            if(!cells.length)continue;
            const rows=groupVisualRows(cells);
            const frag=document.createDocumentFragment();
            rows.forEach((row,rowIndex)=>{
                const table=createLayoutTable({
                    marginTop:rowIndex>0?(hasDividers?'10px':'12px'):'',
                    borderTop:rowIndex>0&&hasDividers?borderCss:'',
                    fixed:true
                });
                const tr=table.insertRow();
                const pcts=widthsAsPercentages(row.items.map(item=>item.rect),gridRect.width);
                row.items.forEach((item,colIndex)=>{
                    const td=tr.insertCell();
                    td.setAttribute('valign','top');
                    td.setAttribute('width',pcts[colIndex]+'%');
                    const padTop=rowIndex>0&&hasDividers?'12px':'8px';
                    const padLeft=colIndex>0?(hasDividers?'14px':'12px'):(hasDividers?'4px':'0');
                    const padRight=colIndex<row.items.length-1&&hasDividers?'14px':(hasDividers?'4px':'0');
                    td.style.cssText=`width:${pcts[colIndex]}%;vertical-align:top;padding:${padTop} ${padRight} 8px ${padLeft};${colIndex>0&&hasDividers?`border-left:${borderCss};`:''}`;
                    item.el.style.width='100%';
                    item.el.style.margin='0';
                    item.el.style.minHeight='';
                    item.el.style.height='';
                    item.el.style.overflow='visible';
                    td.append(item.el);
                });
                frag.append(table);
            });
            grid.replaceWith(frag);
        }
    }

    // Convert inner horizontal CSS grid / flex containers (.kit-row, .kit-kpis, .kit-nav, .kit-pie, template cards) bottom-up.
    function convertInnerMultiColumnToTables(holder){
        // Snapshot layout metrics BEFORE mutating the DOM so every nested container sees accurate rects.
        const candidates=[...holder.querySelectorAll('.kit-row, .kit-kpis, .kit-nav, .kit-pie, div')].filter(el=>{
            if(el.matches('.air-report,.air-masthead,.air-meta,.air-meta-item,.air-grid,.air-cell,.air-cell-body,.air-output,.air-narrative,.kit-legend,.kit-layout'))return false;
            if(el.closest('table')&&!el.matches('.kit-row,.kit-kpis,.kit-nav,.kit-pie'))return false;
            const cs=getComputedStyle(el);
            const isGrid=cs.display==='grid'||cs.display==='inline-grid';
            const isRowFlex=(cs.display==='flex'||cs.display==='inline-flex')&&!cs.flexDirection.startsWith('column');
            if(!isGrid&&!isRowFlex)return false;
            const kids=[...el.children].filter(child=>{
                const childStyle=getComputedStyle(child);
                if(childStyle.display==='none'||childStyle.visibility==='hidden'||childStyle.position==='absolute')return false;
                const r=child.getBoundingClientRect();
                return r.width>0&&r.height>0;
            });
            if(kids.length<2)return false;
            // Skip tiny 10x10 waffle grid of empty color squares (too dense for 100 nested tables) — handled separately if needed.
            if(kids.length>24&&kids.every(k=>k.tagName==='I'))return false;
            const rows=groupVisualRows(kids.map(child=>({el:child,rect:child.getBoundingClientRect()})));
            return rows.some(row=>row.items.length>=2);
        });
        const plans=candidates.map(el=>{
            const rect=el.getBoundingClientRect();
            const cs=getComputedStyle(el);
            const gap=Math.min(16,Math.max(6,Math.round(parseFloat(cs.columnGap||cs.gap)||10)));
            const rowGap=Math.min(16,Math.max(6,Math.round(parseFloat(cs.rowGap||cs.gap)||8)));
            const kids=[...el.children]
                .filter(child=>{const s=getComputedStyle(child);return s.display!=='none'&&s.visibility!=='hidden'&&s.position!=='absolute';})
                .map(child=>({el:child,rect:child.getBoundingClientRect()}))
                .filter(item=>item.rect.width>0&&item.rect.height>0);
            const rows=groupVisualRows(kids);
            const isPie=el.classList.contains('kit-pie');
            return {el,rect,gap,rowGap,rows,isPie};
        });
        // Process deepest nodes first so child containers convert cleanly before their parent containers.
        plans.reverse();
        for(const plan of plans){
            if(!plan.el.isConnected)continue;
            const frag=document.createDocumentFragment();
            plan.rows.forEach((row,rowIdx)=>{
                const table=createLayoutTable({
                    marginTop:rowIdx>0?plan.rowGap+'px':'',
                    fixed:!plan.isPie
                });
                const tr=table.insertRow();
                const pcts=widthsAsPercentages(row.items.map(item=>item.rect),plan.rect.width);
                row.items.forEach((item,colIdx)=>{
                    const td=tr.insertCell();
                    td.setAttribute('valign',plan.isPie?'middle':'top');
                    if(!plan.isPie){
                        td.setAttribute('width',pcts[colIdx]+'%');
                        td.style.width=pcts[colIdx]+'%';
                    }else if(colIdx===0){
                        const w=Math.round(item.rect.width);
                        td.setAttribute('width',String(w));
                        td.style.width=w+'px';
                    }
                    td.style.verticalAlign=plan.isPie?'middle':'top';
                    td.style.padding=colIdx>0?`0 0 0 ${plan.gap}px`:'0';
                    item.el.style.margin='0';
                    item.el.style.flex='';
                    item.el.style.minWidth='';
                    if(item.el.tagName==='A'&&item.el.classList.contains('kit-nav-item')){
                        item.el.style.display='block';
                    }
                    td.append(item.el);
                });
                frag.append(table);
            });
            plan.el.replaceWith(frag);
        }
    }

    // Convert .kit-nav-item flex cards into Outlook-safe 2-cell tables (avoiding baked auto-margin pixel drift).
    function convertNavItemsToEmailTables(holder,lineColor,mutedColor){
        for(const item of [...holder.querySelectorAll('.kit-nav-item')]){
            const href=item.tagName==='A'?item.getAttribute('href'):'';
            const b=item.querySelector(':scope > b');
            const label=item.querySelector(':scope > span');
            const note=item.querySelector(':scope > small');
            const bg=emailColor(item.style.backgroundColor)||'#ffffff';
            const borderColor=emailColor(item.style.borderTopColor)||lineColor||'#dbe4ed';
            const textColor=emailColor(label?.style.color||item.style.color)||'#22364b';
            const noColor=emailColor(b?.style.color)||'#1f5e95';
            const noteColor=emailColor(note?.style.color)||mutedColor||'#6a7d90';
            const table=document.createElement('table');
            table.setAttribute('role','presentation');
            table.setAttribute('width','100%');
            table.setAttribute('cellpadding','0');
            table.setAttribute('cellspacing','0');
            table.setAttribute('border','0');
            table.setAttribute('bgcolor',bg);
            table.style.cssText=`width:100%;border-collapse:collapse;border:1px solid ${borderColor};background-color:${bg};`;
            const tr=table.insertRow();
            const tdMain=tr.insertCell();
            tdMain.setAttribute('valign','middle');
            tdMain.setAttribute('bgcolor',bg);
            tdMain.style.cssText=`padding:9px 12px;text-align:left;vertical-align:middle;line-height:1.45;background-color:${bg};color:${textColor};font-size:14px;`;
            const wrapLink=(content,color,fontSize)=>{
                if(!href)return content;
                const a=document.createElement('a');
                a.setAttribute('href',href);
                a.style.cssText=`color:${color};text-decoration:none;font-size:${fontSize};`;
                a.append(content);
                return a;
            };
            const mainFrag=document.createDocumentFragment();
            if(b){
                const nb=document.createElement('b');
                nb.style.cssText=`color:${noColor};font-weight:700;margin-right:8px;`;
                nb.innerHTML=b.innerHTML;
                mainFrag.append(nb);
            }
            if(label){
                const ns=document.createElement('span');
                ns.style.cssText=`color:${textColor};`;
                ns.innerHTML=label.innerHTML;
                mainFrag.append(ns);
            }else if(!b){
                mainFrag.append(document.createTextNode(item.textContent.trim()));
            }
            tdMain.append(wrapLink(mainFrag,textColor,'14px'));
            if(note){
                const tdNote=tr.insertCell();
                tdNote.setAttribute('align','right');
                tdNote.setAttribute('valign','middle');
                tdNote.setAttribute('bgcolor',bg);
                tdNote.style.cssText=`padding:9px 12px 9px 8px;text-align:right;vertical-align:middle;white-space:nowrap;line-height:1.45;background-color:${bg};color:${noteColor};font-size:11px;`;
                const sm=document.createElement('small');
                sm.style.cssText=`color:${noteColor};font-size:11px;white-space:nowrap;`;
                sm.innerHTML=note.innerHTML;
                tdNote.append(wrapLink(sm,noteColor,'11px'));
            }
            item.replaceWith(table);
        }
    }

    // Build an off-screen, Outlook-ready DOM mirror of the AI report so ReportMsgExport produces clean, exact MSG output.
    async function prepareEmailSheet(doc,{lang,t}){
        await AiReportInteractive.flush();
        let logoSrc=await dataUrl(doc.template.logo).catch(()=>'');
        if(logoSrc&&/^data:image\/svg\+xml/i.test(logoSrc)){
            logoSrc=await rasterizeDataUrl(logoSrc,doc.template.logoWidth||180,0,{background:'#ffffff',scale:2})||logoSrc;
        }
        const reportWidth=Math.max(960,Math.min(1440,Math.round(document.getElementById('airReport')?.getBoundingClientRect().width||1280)));
        const holder=document.createElement('article');
        holder.className='air-report is-preview';
        holder.style.cssText=`position:fixed;left:-100000px;top:0;width:${reportWidth}px;background:#ffffff;color:#22364b;`;
        const themeCss=AiReportView.themeStyle(doc.style?.theme);
        if(themeCss)holder.setAttribute('style',holder.style.cssText+themeCss);
        const frame=AiReportView.frameOf(doc.style?.theme);
        Object.assign(holder.dataset,frame);
        holder.innerHTML=AiReportView.report(doc,{mode:'export',lang,t,month:doc.reportMonth,logoSrc});
        document.body.append(holder);

        try{
            AiReportLayout.apply(holder,cellId=>AiReportModel.findCell(doc,cellId)?.cell?.layout);
            AiReportLayout.fitRows(holder);

            const widgets={};
            for(const cell of AiReportModel.cells(doc))if(cell.output?.widgets?.length)widgets[cell.id]=cell.output.widgets;
            const lookup=(cellId,widgetId)=>(widgets[cellId]||[]).find(item=>item.id===widgetId);
            const palette=AiReportWidgets.paletteOf(doc.style?.theme);

            // 1. Freeze widgets for Outlook email: ECharts -> crisp 2x PNG images at exact measured slot dimensions.
            for(const element of holder.querySelectorAll('[data-widget]')){
                if(element.dataset.hydrated)continue;
                const cellId=element.closest('[data-cell]')?.dataset.cell;
                const widget=lookup(cellId,element.dataset.widget);
                if(!widget)continue;
                element.dataset.hydrated='1';
                if(widget.type==='chart'){
                    const rect=element.getBoundingClientRect();
                    const parentRect=element.parentElement?.getBoundingClientRect();
                    const width=Math.max(240,Math.round(rect.width>40?rect.width:(parentRect?.width||680)));
                    const height=Math.max(140,parseInt(element.style.height,10)||Math.round(rect.height)||320);
                    const png=AiReportWidgets.chartDataUrl?.(widget.spec,palette,{width,height,dark:false,root:holder,pixelRatio:2})||'';
                    if(png){
                        const note=widget.spec?.drill?'<div class="kit-note">交互版可点击下钻查看明细</div>':'';
                        element.innerHTML=`<img src="${png}" width="${width}" height="${height}" alt="" style="display:block;width:${width}px;max-width:100%;height:auto;border:0;">${note}`;
                        element.style.height='auto';
                    }else{
                        delete element.dataset.hydrated;
                    }
                }else if(widget.type==='datatable'){
                    const rows=(widget.spec.rows||[]).slice(0,500);
                    const note=(widget.spec.rows||[]).length>rows.length?`<div class="kit-note">共 ${widget.spec.rows.length} 行，静态版显示前 ${rows.length} 行</div>`:'';
                    element.innerHTML=window.AiReportKit.table(rows,{columns:widget.spec.columns})+note;
                }else if(widget.type==='interactive'){
                    element.innerHTML=window.AiReportSanitize.clean(widget.spec.snapshot||'<p>交互格子尚未加载，请打开预览后再导出 / Open preview before exporting.</p>');
                    element.style.height='auto';
                }else if(widget.type==='tabs'){
                    element.querySelectorAll('.kit-tab-panel').forEach(panel=>{panel.hidden=false;panel.style.display='block';});
                    element.querySelectorAll('.kit-tab-heading').forEach(heading=>{heading.style.display='block';});
                }
            }
            // Fallback for any remaining non-hydrated widgets
            AiReportWidgets.freeze(holder,lookup,{palette});

            // 2. Rasterize every inline <svg> (kit.bar, kit.line, kit.pie, sparkline, interactive SVG) and <canvas> to PNG <img>.
            for(const svg of [...holder.querySelectorAll('svg')]){
                if(svg.classList.contains('air-progress')||svg.getAttribute('aria-hidden')==='true'){svg.remove();continue;}
                const {png,width,height,isInline}=await svgElementToPng(svg);
                if(!png)continue;
                const img=document.createElement('img');
                img.src=png;
                img.setAttribute('width',String(width));
                img.setAttribute('height',String(height));
                img.alt='';
                img.style.cssText=`display:${isInline?'inline-block;vertical-align:middle':'block'};width:${width}px;max-width:100%;height:auto;border:0;`;
                svg.replaceWith(img);
            }
            for(const canvas of [...holder.querySelectorAll('canvas')]){
                try{
                    const rect=canvas.getBoundingClientRect();
                    const w=Math.max(16,Math.round(rect.width||canvas.width||300));
                    const h=Math.max(12,Math.round(rect.height||canvas.height||150));
                    const png=canvas.toDataURL('image/png');
                    const img=document.createElement('img');
                    img.src=png;img.setAttribute('width',String(w));img.setAttribute('height',String(h));img.alt='';
                    img.style.cssText=`display:block;width:${w}px;max-width:100%;height:auto;border:0;`;
                    canvas.replaceWith(img);
                }catch(_){}
            }
            // Ensure every <img> has a raster data URL (for CID embedding) and explicit Outlook pixel dimensions.
            for(const img of [...holder.querySelectorAll('img')]){
                let src=img.getAttribute('src')||'';
                if(!src)continue;
                if(!src.startsWith('data:'))src=await dataUrl(src).catch(()=>'');
                const rect=img.getBoundingClientRect();
                const cssW=Math.round(rect.width||parseFloat(img.style.width)||parseFloat(img.getAttribute('width'))||img.naturalWidth||0);
                const cssH=Math.round(rect.height||parseFloat(img.style.height)||parseFloat(img.getAttribute('height'))||img.naturalHeight||0);
                if(src&&/^data:image\/svg\+xml/i.test(src)){
                    const png=await rasterizeDataUrl(src,cssW||200,cssH||0,{background:'#ffffff',scale:2});
                    if(png)src=png;
                }
                if(src)img.setAttribute('src',src);
                if(cssW>0){
                    img.setAttribute('width',String(cssW));
                    if(!img.style.width)img.style.width=cssW+'px';
                }
                if(cssH>0)img.setAttribute('height',String(cssH));
                img.style.maxWidth='100%';
                img.style.border='0';
            }

            // 3. Remove editing artifacts and empty cells; fix Outlook-hostile inline primitives before layout conversion.
            holder.querySelectorAll('.air-divider,.air-progress,.air-cell-tools,.air-resize,.air-chapter-insert,.air-report-tools,.air-chapter-tools').forEach(el=>el.remove());
            for(const cell of [...holder.querySelectorAll('.air-cell')]){
                const body=cell.querySelector('.air-cell-body');
                if(!body||(!body.textContent.trim()&&!body.querySelector('img,table'))){cell.remove();}
            }
            // Legend swatches: replace empty <i> blocks with Outlook-safe inline-block spans containing &nbsp;.
            for(const swatch of [...holder.querySelectorAll('.kit-legend i, i')]){
                if(swatch.textContent.trim())continue;
                const cs=getComputedStyle(swatch);
                const bg=emailColor(cs.backgroundColor);
                if(!bg)continue;
                const w=Math.max(8,Math.round(parseFloat(cs.width)||10));
                const h=Math.max(8,Math.round(parseFloat(cs.height)||10));
                const span=document.createElement('span');
                span.innerHTML='&nbsp;';
                span.style.cssText=`display:inline-block;width:${w}px;height:${h}px;background-color:${bg};margin-right:5px;vertical-align:middle;font-size:${Math.min(w,h)}px;line-height:${h}px;`;
                swatch.replaceWith(span);
            }
            for(const item of holder.querySelectorAll('.kit-legend > span')){
                item.style.display='inline-block';
                item.style.marginRight='14px';
                item.style.marginBottom='4px';
            }
            for(const h2 of holder.querySelectorAll('.air-chapter > h2')){
                const cs=getComputedStyle(h2);
                if(cs.display==='none'){h2.remove();continue;}
                h2.style.display='block';
                const num=h2.querySelector('.air-chapter-no');
                if(num)num.style.marginRight='10px';
            }
            const mastLogo=holder.querySelector('.air-masthead img.air-logo');
            if(mastLogo){
                const wrap=document.createElement('div');
                wrap.setAttribute('align','center');
                wrap.style.cssText='text-align:center;margin:0 auto 12px;';
                mastLogo.style.display='inline-block';
                mastLogo.style.margin='0 auto';
                mastLogo.before(wrap);
                wrap.append(mastLogo);
            }

            // 4. Bake computed visual styles while all CSS selectors & variables still apply.
            const rootStyle=getComputedStyle(holder);
            const lineColor=emailColor(rootStyle.getPropertyValue('--air-line').trim())||'#dbe4ed';
            const softBg=emailColor(rootStyle.getPropertyValue('--air-soft').trim())||'#f3f7fb';
            const mutedColor=emailColor(rootStyle.getPropertyValue('--air-muted').trim())||'#6a7d90';
            const dividerColor=emailColor(rootStyle.getPropertyValue('--rep-divider-color').trim())||'#cdd8e3';
            bakeComputedStyles(holder);

            // 5. Convert CSS Grid & horizontal Flex structures into Outlook-native HTML tables using real layout boxes.
            convertMetaToEmailTable(holder,lineColor,softBg,mutedColor);
            convertInnerMultiColumnToTables(holder);
            convertNavItemsToEmailTables(holder,lineColor,mutedColor);
            convertGridsToEmailTables(holder,frame.dividers,dividerColor);

            // Normalize data tables with explicit full-width & clean Outlook borders.
            for(const table of holder.querySelectorAll('table.kit-table')){
                table.setAttribute('width','100%');
                table.setAttribute('cellpadding','6');
                table.setAttribute('cellspacing','0');
                table.setAttribute('border','0');
                table.style.width='100%';
                table.style.borderCollapse='collapse';
            }

            holder.style.width=reportWidth+'px';
            return {holder,reportWidth,cleanup:()=>holder.remove()};
        }catch(error){
            holder.remove();
            throw error;
        }
    }

    function download(name,blob){const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=name;document.body.append(link);link.click();setTimeout(()=>{URL.revokeObjectURL(link.href);link.remove();},1000);}
    async function html(doc,options){download(safeName(doc.name)+'-'+doc.reportMonth+'.html',new Blob([await standalone(doc,{...options,interactive:true})],{type:'text/html;charset=utf-8'}));}
    async function msg(doc,options){
        const subject=`${doc.name||'AI 月报'} ${doc.reportMonth||''}`.trim().slice(0,200);
        const filename=`${safeName(doc.name)}-${doc.reportMonth||'report'}.msg`;
        if(window.ReportMsgExport?.download){
            const sheet=await prepareEmailSheet(doc,options);
            try{
                await window.ReportMsgExport.download(sheet.holder,subject,filename);
            }finally{
                sheet.cleanup();
            }
            return;
        }
        const body=await standalone(doc,options),text=new DOMParser().parseFromString(body,'text/html').body.innerText.slice(0,200000);
        const response=await fetch('/api/report-msg/export',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({subject,html:body,text})});
        if(!response.ok){let message='MSG export failed';try{message=(await response.json()).message||message;}catch(_){}throw new Error(message);}
        download(filename,await response.blob());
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
    window.AiReportExport={standalone,prepareEmailSheet,html,msg,skill,print};
})();
