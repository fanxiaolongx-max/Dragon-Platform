/* Shared extraction semantics for monthly previews and archived import rules. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MetricExtraction=api;})(typeof window==='object'?window:globalThis,function(){
'use strict';
function getMetricRuleConditions(rule) {
    return Array.isArray(rule && rule.conditions)
        ? rule.conditions.filter(item => item && item.column && item.value !== undefined && String(item.value).trim() !== '')
        : [];
}

// 条件值别名：业务名称改过（如「e&系统部」改成「etisalat系统部」）时写成
// [e&系统部]|[etisalat系统部]，任一别名命中即满足。只有整串都是「[..]|[..]」形式才按别名拆，
// 普通值里出现的竖线仍按原文匹配；别名里的「空」「非空」与单独的 [空]/[非空] 含义相同。
const ALIAS_LIST = /^\[[^\[\]|]*\](?:\s*\|\s*\[[^\[\]|]*\])+$/;
function metricConditionAliases(pattern) {
    // 绝大多数条件值不含别名；逐格匹配时先用最便宜的判断排除
    if (typeof pattern === 'string' && !pattern.includes('|')) return null;
    const text = String(pattern === undefined || pattern === null ? '' : pattern).trim();
    if (!ALIAS_LIST.test(text)) return null;
    return Array.from(text.matchAll(/\[([^\[\]|]*)\]/g), match => match[1].trim()).filter(Boolean)
        .map(alias => (alias === '空' || alias === '非空' ? `[${alias}]` : alias));
}

function singleCellMatches(str, expected) {
    if (expected === '[空]') return str === '';
    if (expected === '[非空]') return str !== '';
    return str.includes(expected);
}

function metricRuleCellMatches(cellVal, pattern) {
    const str = cellVal !== undefined && cellVal !== null ? String(cellVal).trim() : '';
    const aliases = metricConditionAliases(pattern);
    if (aliases) return aliases.some(alias => singleCellMatches(str, alias));
    return singleCellMatches(str, String(pattern === undefined || pattern === null ? '' : pattern).trim());
}

/** 把一组别名写回条件值：只有一个时保持原样，多个时写成 [a]|[b] */
function formatMetricConditionAliases(aliases) {
    const list = Array.from(new Set((aliases || []).map(item => String(item ?? '').trim()).filter(Boolean)));
    if (list.length <= 1) return list[0] || '';
    return list.map(alias => (/^\[(?:空|非空)\]$/.test(alias) ? alias : `[${alias}]`)).join('|');
}

function metricRuleRowMatches(row, rule, includePrimary = true) {
    // 每行每条规则都会走到这里，避免逐行创建闭包
    const useOr = Boolean(rule && rule.type === 'extract_multi' && rule.filterLogic === 'or');
    const hasPrimary = Boolean(includePrimary && rule && rule.colX);
    if (hasPrimary && metricRuleCellMatches(row && row[rule.colX], rule.valY) === useOr) return useOr;
    const conditions = getMetricRuleConditions(rule);
    if (!hasPrimary && !conditions.length) return true;
    for (const item of conditions) {
        if (metricRuleCellMatches(row && row[item.column], item.value) === useOr) return useOr;
    }
    return !useOr;
}

function parseMetricNumericValue(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? { value, isPercent: false } : null;
    let text = String(value === undefined || value === null ? '' : value).trim();
    if (!text) return null;
    const isPercent = text.endsWith('%');
    if (isPercent) text = text.slice(0, -1).trim();
    const negativeByParentheses = /^\(.*\)$/.test(text);
    if (negativeByParentheses) text = text.slice(1, -1).trim();
    text = text.replace(/[,，\s]/g, '').replace(/^[¥￥$€£]/, '');
    if (!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(text)) return null;
    const number = Number(text);
    if (!Number.isFinite(number)) return null;
    return { value: negativeByParentheses ? -number : number, isPercent };
}

function aggregateMetricRowValues(rows, rule) {
    if (rule.aggregation === 'first') return rows?.length ? (rows[0]?.[rule.colZ] ?? '--') : '--';
    const parsed = (rows || []).map(row => parseMetricNumericValue(row && row[rule.colZ])).filter(Boolean);
    if (!parsed.length) return '--';
    const method = rule.aggregation || 'sum';
    let result;
    if (method === 'count') result = parsed.length;
    else if (method === 'avg') result = parsed.reduce((sum, item) => sum + item.value, 0) / parsed.length;
    else if (method === 'max') result = Math.max(...parsed.map(item => item.value));
    else if (method === 'min') result = Math.min(...parsed.map(item => item.value));
    else result = parsed.reduce((sum, item) => sum + item.value, 0);
    result = Number(result.toFixed(12));
    return method !== 'count' && parsed.every(item => item.isPercent) ? `${result}%` : result;
}


function evaluate(rows,rule){
 const indexes=[];const matched=[];
 (rows||[]).forEach((row,index)=>{if(metricRuleRowMatches(row,rule)){indexes.push(index);matched.push(row);}});
 let value;
 if(rule.type==='extract')value=matched.length?(matched[0][rule.colZ]??'--'):'--';
 else if(rule.type==='count')value=matched.filter(row=>metricRuleCellMatches(row[rule.colZ],rule.valK)).length;
 else if(rule.type==='ratio')value=matched.length?Math.round((matched.filter(row=>metricRuleCellMatches(row[rule.colZ],rule.valK)).length/matched.length)*100)+'%':'0%';
 else value=aggregateMetricRowValues(matched,rule);
 return {value,indexes,matchedCount:matched.length,numericCount:matched.filter(row=>parseMetricNumericValue(row[rule.colZ])).length};
}
return {aliases:metricConditionAliases,formatAliases:formatMetricConditionAliases,conditions:getMetricRuleConditions,cellMatches:metricRuleCellMatches,rowMatches:metricRuleRowMatches,parseNumber:parseMetricNumericValue,aggregate:aggregateMetricRowValues,evaluate};
});
