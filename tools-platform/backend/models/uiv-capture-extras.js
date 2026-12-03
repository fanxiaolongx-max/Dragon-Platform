/**
 * UIVF12 批脚本「附加抓取」注册表
 *
 * 批脚本除了下载 CSV（进入数据导入页的智能分流），还可以顺带抓取其他结构化内容，
 * 例如 NetCare / DataFab 专题分析的全量 JSON 快照。这类内容不是表格，不能走 CSV 分流，
 * 而是由数据导入页在处理自动导入会话时，按 kind 分流到各自的数据库。
 *
 * 新增一种附加内容只需：
 *   1. 在 CAPTURE_EXTRA_KINDS 里登记 kind：detect（识别载荷）与 importPayload（写入目标库）；
 *   2. 在 BUILTIN_CAPTURE_SCRIPTS 里登记要出现在脚本仓库里的内置抓取任务；
 *   3. 在 frontend/js/uivf12/capture-extras.js 里登记浏览器端如何在目标站点生成载荷。
 */
'use strict';

const BUILTIN_CAPTURE_CATEGORY = '专题分析';
const BUILTIN_SCRIPT_PREFIX = 'builtin-capture-';

const CAPTURE_EXTRA_KINDS = {
    'topic-snapshot': {
        label: '专题分析快照',
        target: '/topic-analysis',
        detect: payload => Boolean(payload && typeof payload === 'object' && payload.schema === 'uivf12-topic-snapshot'),
        async importPayload(payload, { name } = {}) {
            const repo = require('./topic-snapshots-repository');
            const result = await repo.saveSnapshot(payload, { name });
            return {
                id: result.item && result.item.id,
                platform: result.item && result.item.platform,
                created: !!result.created,
                message: result.created ? '已保存到专题分析' : '相同专题快照已存在，已更新导入时间'
            };
        }
    }
};

const BUILTIN_CAPTURE_SCRIPTS = [
    {
        id: `${BUILTIN_SCRIPT_PREFIX}topic-netcare`,
        name: 'NetCare 专题分析全量数据',
        category: BUILTIN_CAPTURE_CATEGORY,
        url: 'https://netcare.huawei.com/',
        captureExtra: { kind: 'topic-snapshot', platform: 'netcare' }
    },
    {
        id: `${BUILTIN_SCRIPT_PREFIX}topic-datafab`,
        name: 'DataFab 专题分析全量数据',
        category: BUILTIN_CAPTURE_CATEGORY,
        url: 'https://datafab-pro.gtsdata.huawei.com/',
        captureExtra: { kind: 'topic-snapshot', platform: 'datafab' }
    }
];

function isBuiltinCaptureScriptId(id) {
    return String(id || '').startsWith(BUILTIN_SCRIPT_PREFIX);
}

function listBuiltinCaptureScripts() {
    return BUILTIN_CAPTURE_SCRIPTS.map(script => ({
        ...script,
        captureExtra: { ...script.captureExtra },
        builtin: true,
        code: '',
        consoleCode: ''
    }));
}

/** 优先用上传方声明的 kind；声明缺失或不认识时按载荷内容识别 */
function resolveKind(kind, payload) {
    const declared = CAPTURE_EXTRA_KINDS[kind];
    if (declared && declared.detect(payload)) return kind;
    return Object.keys(CAPTURE_EXTRA_KINDS).find(key => CAPTURE_EXTRA_KINDS[key].detect(payload)) || '';
}

function describeKind(kind) {
    const entry = CAPTURE_EXTRA_KINDS[kind];
    return entry ? { kind, label: entry.label, target: entry.target } : { kind, label: kind, target: '' };
}

async function importExtra(kind, payload, meta = {}) {
    const resolved = resolveKind(kind, payload);
    if (!resolved) {
        const error = new Error('无法识别的附加抓取内容');
        error.status = 400;
        error.code = 'UIV_CAPTURE_EXTRA_UNKNOWN';
        throw error;
    }
    const result = await CAPTURE_EXTRA_KINDS[resolved].importPayload(payload, meta);
    return { ...describeKind(resolved), ...result };
}

module.exports = {
    BUILTIN_CAPTURE_CATEGORY,
    CAPTURE_EXTRA_KINDS,
    isBuiltinCaptureScriptId,
    listBuiltinCaptureScripts,
    resolveKind,
    describeKind,
    importExtra
};
