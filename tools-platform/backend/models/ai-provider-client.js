const https = require('node:https');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const NATIVE_FETCH = typeof globalThis.fetch === 'function' ? globalThis.fetch : null;
const { parseToolArgs } = require('./ai-tool-arguments');
const ASCEND_HOST_RE = /(^|\.)models\.ascend\.huawei\.com$/i;
const ASCEND_ASYNC_MEDIA_MODEL_RE = /^(?:qwen-image|minimax-h\d+|gpt-image|dall-e|imagen|flux)/i;
const DEFAULT_BASE_URLS = {
    gemini: 'https://generativelanguage.googleapis.com/v1beta',
    openai: 'https://api.openai.com/v1',
    anthropic: 'https://api.anthropic.com/v1',
    minimax: 'https://api.minimax.io/v1',
    'openai-compatible': 'https://api.openai.com/v1'
};
// 桌面版注入的上游请求实现（Electron 网络栈，跟随系统 / 企业代理和 PAC）；未注入时用 Node 自带 fetch 直连
let desktopUpstreamFetch = null;
function configureUpstreamFetch(fetchImpl) { desktopUpstreamFetch = typeof fetchImpl === 'function' ? fetchImpl : null; }
const VALID_AUTH_MODES = new Set(['bearer', 'x-api-key', 'api-key', 'x-goog-api-key', 'none', 'custom']);
const aiUsageRepo = require('./ai-usage-repository');
const { redactText, redactValue } = require('./ai-sensitive-data');

function httpsInsecureFetch(url, init = {}, redirectsLeft = 3) {
    return new Promise((resolve, reject) => {
        let parsed;
        try {
            parsed = new URL(String(url));
        } catch (err) {
            return reject(err);
        }
        if (init.signal?.aborted) {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            return reject(abortErr);
        }
        const headers = {};
        if (init.headers) {
            for (const [k, v] of Object.entries(init.headers)) {
                if (v !== undefined && v !== null) headers[k] = String(v);
            }
        }
        const bodyBuf = init.body !== undefined && init.body !== null
            ? (Buffer.isBuffer(init.body) ? init.body : Buffer.from(String(init.body), 'utf8'))
            : null;
        if (bodyBuf && !Object.keys(headers).some(k => k.toLowerCase() === 'content-length')) {
            headers['Content-Length'] = String(bodyBuf.length);
        }
        let settled = false;
        let onAbort = null;
        const cleanup = () => {
            if (init.signal && onAbort) {
                init.signal.removeEventListener('abort', onAbort);
                onAbort = null;
            }
        };
        const req = https.request({
            protocol: parsed.protocol,
            hostname: parsed.hostname,
            port: parsed.port || 443,
            path: `${parsed.pathname}${parsed.search}`,
            method: init.method || 'GET',
            headers,
            rejectUnauthorized: false
        }, incomingRes => {
            const status = Number(incomingRes.statusCode || 500);
            const location = incomingRes.headers?.location;
            if ([301, 302, 307, 308].includes(status) && location && redirectsLeft > 0) {
                incomingRes.resume();
                cleanup();
                const nextUrl = new URL(location, parsed);
                const nextHeaders = { ...headers };
                if (nextUrl.origin !== parsed.origin) {
                    for (const key of Object.keys(nextHeaders)) {
                        if (/^(?:authorization|x-api-key|api-key|x-goog-api-key|cookie)$/i.test(key)) delete nextHeaders[key];
                    }
                }
                const nextMethod = [307, 308].includes(status) ? (init.method || 'GET') : 'GET';
                const nextBody = [307, 308].includes(status) ? bodyBuf : undefined;
                settled = true;
                httpsInsecureFetch(nextUrl.toString(), { ...init, method: nextMethod, headers: nextHeaders, body: nextBody }, redirectsLeft - 1)
                    .then(resolve, reject);
                return;
            }
            const responseHeaders = new Headers();
            for (const [k, v] of Object.entries(incomingRes.headers || {})) {
                if (Array.isArray(v)) v.forEach(item => responseHeaders.append(k, String(item)));
                else if (v !== undefined) responseHeaders.set(k, String(v));
            }
            incomingRes.once('end', cleanup);
            incomingRes.once('close', cleanup);
            settled = true;
            const stream = status === 204 || status === 304 ? null : Readable.toWeb(incomingRes);
            resolve(new Response(stream, {
                status,
                statusText: incomingRes.statusMessage || '',
                headers: responseHeaders
            }));
        });
        req.on('error', err => {
            cleanup();
            if (settled) return;
            settled = true;
            reject(err);
        });
        if (init.signal) {
            onAbort = () => {
                cleanup();
                const abortErr = new Error('The operation was aborted.');
                abortErr.name = 'AbortError';
                req.destroy(abortErr);
                if (!settled) {
                    settled = true;
                    reject(abortErr);
                }
            };
            init.signal.addEventListener('abort', onAbort, { once: true });
        }
        if (bodyBuf) req.write(bodyBuf);
        req.end();
    });
}

function normalizeProvider(provider) {
    const value = String(provider || '').trim().toLowerCase();
    if (['gemini', 'openai', 'anthropic', 'minimax', 'openai-compatible'].includes(value)) return value;
    return 'gemini';
}

function trimSlash(value) {
    return String(value || '').replace(/\/+$/, '');
}

function isAscendHost(rawUrl = '') {
    try {
        const text = String(rawUrl || '').trim();
        if (!text) return false;
        const parsed = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`);
        return ASCEND_HOST_RE.test(parsed.hostname);
    } catch {
        return false;
    }
}

function isAscendAsyncMedia(settings = {}) {
    if (!isAscendHost(settings.apiBaseUrl || '')) return false;
    if (settings.category === 'image' || settings.category === 'video') return true;
    return ASCEND_ASYNC_MEDIA_MODEL_RE.test(String(settings.model || '').trim());
}

function getAscendApiRoot(rawBase = '') {
    let base = trimSlash(rawBase);
    base = trimSlash(base.replace(/\/(?:chat\/completions|images\/generations|videos(?:\/__probe__)?)$/i, ''));
    if (base && !/\/v\d+[a-z0-9]*$/i.test(base)) base = `${base}/v1`;
    return base;
}

function sleepWithSignal(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            const err = new Error('The operation was aborted.');
            err.name = 'AbortError';
            return reject(err);
        }
        const timer = setTimeout(() => {
            if (signal && onAbort) signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            const err = new Error('The operation was aborted.');
            err.name = 'AbortError';
            reject(err);
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
}

function getBaseUrl(settings = {}) {
    const provider = normalizeProvider(settings.provider);
    let base = trimSlash(settings.apiBaseUrl || DEFAULT_BASE_URLS[provider]);
    if ((provider === 'openai' || provider === 'openai-compatible' || provider === 'minimax') && /\/(?:chat\/completions|images\/generations|videos(?:\/__probe__)?)$/i.test(base)) {
        base = trimSlash(base.replace(/\/(?:chat\/completions|images\/generations|videos(?:\/__probe__)?)$/i, ''));
    } else if (provider === 'anthropic') {
        if (/\/messages$/i.test(base)) base = trimSlash(base.replace(/\/messages$/i, ''));
        // 与 Anthropic SDK / Claude Code 的约定一致：基地址只填到域名或网关前缀（如 http://host:port、…/anthropic）时，
        // 实际请求是 {基地址}/v1/messages；已带 /v1 等版本段的不再追加
        if (base && !/\/v\d+[a-z0-9]*$/i.test(base)) base = `${base}/v1`;
    }
    return base;
}

const SAFE_DIAGNOSTIC_HEADERS = new Set([
    'content-type',
    'x-request-id',
    'request-id',
    'x-trace-id',
    'trace-id',
    'x-amzn-requestid',
    'cf-ray',
    'via',
    'server',
    'retry-after',
    'date'
]);

function sanitizeEndpointUrl(url = '', secrets = []) {
    let raw = String(url || '').trim();
    if (!raw) return '';
    try {
        const parsed = new URL(raw);
        let masked = parsed.toString();
        for (const param of ['key', 'api_key', 'apikey', 'token', 'access_token']) {
            if (parsed.searchParams.has(param)) {
                masked = masked.replace(new RegExp(`([?&]${param}=)[^&#\\s]+`, 'gi'), '$1[REDACTED]');
            }
        }
        raw = masked;
    } catch {
        raw = raw.replace(/([?&](?:key|api_key|apikey|token|access_token)=)[^&#\s]+/gi, '$1[REDACTED]');
    }
    return redactText(raw, { secrets });
}

function pickResponseHeaders(res) {
    const out = {};
    if (!res || !res.headers || typeof res.headers.forEach !== 'function') return out;
    res.headers.forEach((value, key) => {
        const lower = String(key || '').toLowerCase();
        if (SAFE_DIAGNOSTIC_HEADERS.has(lower) && Object.keys(out).length < 12) {
            out[lower] = String(value || '').slice(0, 300);
        }
    });
    return out;
}

function extractStructuredGatewayError(body = '') {
    const text = String(body || '').trim();
    if (!text || !/^\s*\{/.test(text)) return {};
    try {
        const data = JSON.parse(text);
        if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
        const nested = data.error && typeof data.error === 'object' ? data.error : null;
        const message = String(
            nested?.message || nested?.msg || data.message || data.msg || data.detail
            || (typeof data.error === 'string' ? data.error : '') || ''
        ).trim();
        const code = String(nested?.code ?? nested?.type ?? data.code ?? data.type ?? '').trim();
        const source = String(data.source || nested?.source || '').trim();
        return {
            ...(message ? { providerMessage: message.slice(0, 800) } : {}),
            ...(code ? { providerCode: code.slice(0, 120) } : {}),
            ...(source ? { gatewaySource: source.slice(0, 120) } : {})
        };
    } catch {
        return {};
    }
}

function attachHttpResponseMeta(error, { res, rawBody = '', endpoint = '' } = {}) {
    if (!error || typeof error !== 'object') return error;
    const status = Number(res && res.status) || 0;
    if (status) {
        error.status = error.status || status;
        error.statusCode = error.statusCode || status;
        error.upstreamStatus = error.upstreamStatus || status;
        error.upstreamStatusText = String(res?.statusText || '');
    }
    error.endpoint = error.endpoint || sanitizeEndpointUrl(res?.url || endpoint || '');
    error.responseContentType = String(res?.headers?.get?.('content-type') || '');
    error.responseHeaders = pickResponseHeaders(res);
    error.rawBody = String(rawBody || '').slice(0, 4000);
    const parsed = extractStructuredGatewayError(rawBody);
    if (parsed.providerMessage) error.providerMessage = parsed.providerMessage;
    if (parsed.providerCode) error.providerCode = parsed.providerCode;
    if (parsed.gatewaySource) error.gatewaySource = parsed.gatewaySource;
    return error;
}

// 统一消息模型：
//   { role:'user',  content }
//   { role:'model', content, toolCalls?: [{ id, name, args, thoughtSignature? }] }
//   （thoughtSignature 是 Gemini 3 的思考签名，原样回传；其他供应商忽略）
//   { role:'tool',  toolResults: [{ id, name, content, isError? }] }
// 旧调用方只传 { role, content }，输出与过去完全一致。
function normalizeMessages(messages = []) {
    return (Array.isArray(messages) ? messages : [])
        .map(msg => {
            if (!msg) return null;
            if (msg.role === 'tool') {
                const toolResults = (Array.isArray(msg.toolResults) ? msg.toolResults : [])
                    .map(item => ({
                        id: String(item && item.id || ''),
                        name: String(item && item.name || ''),
                        content: String(item && item.content || ''),
                        isError: Boolean(item && item.isError)
                    }));
                return toolResults.length ? { role: 'tool', content: '', toolResults } : null;
            }
            const role = msg.role === 'model' || msg.role === 'assistant' ? 'model' : 'user';
            const content = String(msg.content || '');
            const toolCalls = role === 'model' && Array.isArray(msg.toolCalls) && msg.toolCalls.length
                ? msg.toolCalls.map(call => {
                    const out = {
                        id: String(call && call.id || ''),
                        name: String(call && call.name || ''),
                        args: call && call.args && typeof call.args === 'object' ? call.args : {}
                    };
                    const signature = toolThoughtSignature(call);
                    if (signature) out.thoughtSignature = signature;
                    return out;
                })
                : null;
            // Pictures the model should look at: [{ mimeType, data (base64) }] on user turns, raster formats only.
            const images = role === 'user' && Array.isArray(msg.images)
                ? msg.images.filter(image => image && /^image\/(png|jpeg|webp|gif)$/.test(image.mimeType) && typeof image.data === 'string' && image.data.length <= 10 * 1024 * 1024).slice(0, 6).map(image => ({ mimeType: image.mimeType, data: image.data }))
                : [];
            const audio=role==='user'&&Array.isArray(msg.audio)?msg.audio.filter(item=>item&&/^audio\/(webm|mp4|wav|mpeg)$/.test(item.mimeType)&&typeof item.data==='string'&&item.data.length<=12*1024*1024).slice(0,1).map(({mimeType,data})=>({mimeType,data})):[];
            if (!content && !toolCalls && !images.length&&!audio.length) return null;
            if (toolCalls) return { role, content, toolCalls };
            return {role,content,...(images.length?{images}:{}),...(audio.length?{audio}:{})};
        })
        .filter(Boolean);
}

// ── 工具调用：统一定义 { name, description, parameters } 映射到各供应商 ──
function normalizeTools(tools) {
    return (Array.isArray(tools) ? tools : [])
        .filter(tool => tool && tool.name)
        .map(tool => ({
            name: String(tool.name),
            description: String(tool.description || ''),
            parameters: tool.parameters && typeof tool.parameters === 'object' ? tool.parameters : { type: 'object', properties: {} }
        }));
}


function toOpenAiMessages(messages, systemInstruction, { model = '' } = {}) {
    const out = [];
    if (systemInstruction) out.push({ role: 'system', content: systemInstruction });
    normalizeMessages(messages).forEach(msg => {
        if (msg.role === 'tool') {
            msg.toolResults.forEach(result => out.push({ role: 'tool', tool_call_id: result.id, content: result.content }));
            return;
        }
        if (msg.role === 'model' && msg.toolCalls) {
            const needsPlaceholder = requiresGeminiThoughtSignature(model) && !msg.toolCalls.some(call => call.thoughtSignature);
            out.push({
                role: 'assistant',
                content: msg.content || null,
                tool_calls: msg.toolCalls.map((call, index) => ({
                    id: call.id,
                    type: 'function',
                    function: { name: call.name, arguments: JSON.stringify(call.args || {}) },
                    ...((call.thoughtSignature || (needsPlaceholder && index === 0)) ? {
                        extra_content: { google: { thought_signature: call.thoughtSignature || GEMINI_PLACEHOLDER_THOUGHT_SIGNATURE } }
                    } : {})
                }))
            });
            return;
        }
        if (msg.images) {
            out.push({ role: 'user', content: [...(msg.content ? [{ type: 'text', text: msg.content }] : []), ...msg.images.map(image => ({ type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data}` } }))] });
            return;
        }
        out.push({ role: msg.role === 'model' ? 'assistant' : 'user', content: msg.content });
    });
    return out;
}

function toOpenAiTools(tools) {
    return normalizeTools(tools).map(tool => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters }
    }));
}

function toolThoughtSignature(call) {
    const signature = call?.thoughtSignature || call?.thought_signature || call?.extra_content?.google?.thought_signature;
    return typeof signature === 'string' ? signature : '';
}

function collectOpenAiToolCalls(toolCalls) {
    return (Array.isArray(toolCalls) ? toolCalls : [])
        .filter(call => call && call.function && call.function.name)
        .map((call, index) => ({
            id: String(call.id || `call_${index}`),
            name: String(call.function.name),
            args: parseToolArgs(call.function.arguments),
            ...(toolThoughtSignature(call) ? { thoughtSignature: toolThoughtSignature(call) } : {})
        }));
}

// 流式 tool_calls 片段按 index 累积，收口时再解析 arguments。
function createOpenAiToolCallAccumulator() {
    const slots = new Map();
    return {
        push(deltaToolCalls) {
            (Array.isArray(deltaToolCalls) ? deltaToolCalls : []).forEach((item, position) => {
                if (!item) return;
                const index = Number.isInteger(item.index) ? item.index : position;
                const slot = slots.get(index) || { id: '', name: '', args: '' };
                if (item.id) slot.id = String(item.id);
                if (item.function && item.function.name) slot.name += String(item.function.name);
                if (item.function && item.function.arguments) slot.args += String(item.function.arguments);
                // 签名是独立的不透明字段，可能在只含 extra_content 的末尾分片到达。
                // 重复发送的完整签名不能像 arguments 一样拼接。
                if (toolThoughtSignature(item)) slot.thoughtSignature = toolThoughtSignature(item);
                slots.set(index, slot);
            });
        },
        finish() {
            return [...slots.entries()]
                .sort((a, b) => a[0] - b[0])
                .filter(([, slot]) => slot.name)
                .map(([index, slot]) => ({ id: slot.id || `call_${index}`, name: slot.name, args: parseToolArgs(slot.args), ...(slot.thoughtSignature ? { thoughtSignature: slot.thoughtSignature } : {}) }));
        }
    };
}

function toAnthropicMessages(messages) {
    return normalizeMessages(messages).map(msg => {
        if (msg.role === 'tool') {
            return {
                role: 'user',
                content: msg.toolResults.map(result => ({
                    type: 'tool_result',
                    tool_use_id: result.id,
                    content: result.content,
                    ...(result.isError ? { is_error: true } : {})
                }))
            };
        }
        if (msg.role === 'model' && msg.toolCalls) {
            const blocks = [];
            if (msg.content) blocks.push({ type: 'text', text: msg.content });
            msg.toolCalls.forEach(call => blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.args || {} }));
            return { role: 'assistant', content: blocks };
        }
        if (msg.images) return { role: 'user', content: [...msg.images.map(image => ({ type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data } })), ...(msg.content ? [{ type: 'text', text: msg.content }] : [])] };
        return { role: msg.role === 'model' ? 'assistant' : 'user', content: msg.content };
    });
}

function toAnthropicTools(tools) {
    return normalizeTools(tools).map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }));
}

function extractAnthropicToolCalls(data) {
    const parts = Array.isArray(data && data.content) ? data.content : [];
    return parts
        .filter(part => part && part.type === 'tool_use' && part.name)
        .map((part, index) => ({ id: String(part.id || `toolu_${index}`), name: String(part.name), args: parseToolArgs(part.input) }));
}

// Gemini 的 schema 不接受部分 JSON Schema 关键字。
function sanitizeGeminiSchema(schema) {
    if (Array.isArray(schema)) return schema.map(sanitizeGeminiSchema);
    if (!schema || typeof schema !== 'object') return schema;
    const out = {};
    Object.entries(schema).forEach(([key, value]) => {
        if (['additionalProperties', '$schema', 'default', 'examples', 'title'].includes(key)) return;
        out[key] = key === 'properties' && value && typeof value === 'object'
            ? Object.fromEntries(Object.entries(value).map(([name, sub]) => [name, sanitizeGeminiSchema(sub)]))
            : sanitizeGeminiSchema(value);
    });
    return out;
}

// Gemini 3 起，历史里的 functionCall 必须带回模型给的 thoughtSignature，否则 400。
// 旧转录或从其他供应商切换来的历史没有签名：按官方说明，用占位签名跳过校验（每个模型回合只需第一个调用带）。
const GEMINI_PLACEHOLDER_THOUGHT_SIGNATURE = 'skip_thought_signature_validator';

function requiresGeminiThoughtSignature(model = '') {
    return /gemini-(?:[3-9]|\d{2,})(?:\.|-|$)/i.test(String(model || ''));
}

function toGeminiContents(messages, { model = '' } = {}) {
    const needsSignature = requiresGeminiThoughtSignature(model);
    const contents = normalizeMessages(messages).map(msg => {
        if (msg.role === 'tool') {
            return {
                role: 'user',
                parts: msg.toolResults.map(result => ({
                    functionResponse: { name: result.name, response: { result: result.content, isError: result.isError } }
                }))
            };
        }
        if (msg.role === 'model' && msg.toolCalls) {
            const parts = [];
            if (msg.content) parts.push({ text: msg.content });
            const hasSignature = msg.toolCalls.some(call => call.thoughtSignature);
            msg.toolCalls.forEach((call, index) => {
                const part = { functionCall: { name: call.name, args: call.args || {} } };
                if (call.thoughtSignature) part.thoughtSignature = call.thoughtSignature;
                else if (needsSignature && !hasSignature && index === 0) part.thoughtSignature = GEMINI_PLACEHOLDER_THOUGHT_SIGNATURE;
                parts.push(part);
            });
            return { role: 'model', parts };
        }
        if (msg.images || msg.audio) return {role:'user',parts:[...[...(msg.images||[]),...(msg.audio||[])].map(item=>({inlineData:item})),...(msg.content?[{text:msg.content}]:[])]};
        return { role: msg.role === 'model' ? 'model' : 'user', parts: [{ text: msg.content }] };
    });
    // 兜底：Gemini 要求带 functionCall 的模型回合紧跟用户消息或工具结果；相邻的模型回合合并为一个（文字在前、调用在后）。
    return contents.reduce((merged, content) => {
        const previous = merged[merged.length - 1];
        if (previous && previous.role === 'model' && content.role === 'model') previous.parts.push(...content.parts);
        else merged.push(content);
        return merged;
    }, []);
}

function toGeminiTools(tools) {
    const declarations = normalizeTools(tools).map(tool => ({
        name: tool.name,
        description: tool.description,
        parameters: sanitizeGeminiSchema(tool.parameters)
    }));
    return declarations.length ? [{ functionDeclarations: declarations }] : [];
}

// Gemini 没有工具调用 id，按 name:index 合成，回传时只看顺序与名称。
function extractGeminiToolCalls(data, offset = 0) {
    const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    return (Array.isArray(parts) ? parts : [])
        .filter(part => part && part.functionCall && part.functionCall.name)
        .map((part, index) => {
            const call = {
                id: `${part.functionCall.name}:${offset + index}`,
                name: String(part.functionCall.name),
                args: parseToolArgs(part.functionCall.args)
            };
            const signature = part.thoughtSignature || part.thought_signature;
            if (typeof signature === 'string' && signature) call.thoughtSignature = signature;
            return call;
        });
}

// 400 类工具调用错误分三种，只有明确表示「不支持工具」的才提示切换模型：
//   - 缺思考签名 / 工具调用历史顺序不合规：模型支持工具，是请求历史的问题；
//   - 网关不认识 tools 参数、模型不支持函数调用：提示换模型。
const TOOL_HISTORY_ERROR = /function call turn|function response turn|tool_use[\s\S]*tool_result|tool_result[\s\S]*tool_use|tool_call_id|must be followed by|immediately after/i;
const TOOLS_UNSUPPORTED_ERROR = /unknown parameter|unrecognized (?:request )?(?:argument|parameter|field|name)|not support|unsupported|function calling is not|tools? (?:is|are) not (?:enabled|available|allowed)|extra inputs are not permitted/i;

function markToolsUnsupported(error, toolsSent) {
    if (!toolsSent) return error;
    const status = Number(error && (error.status || error.statusCode));
    const message = String(error && error.message || '');
    if (![400, 404, 422].includes(status)) return error;
    if (/thought[_ ]?signature/i.test(message)) {
        error.code = 'AI_TOOL_SIGNATURE_MISSING';
        error.message = `Gemini 拒绝了工具调用历史：缺少思考签名（thought_signature）。模型支持工具调用，请点「新对话」后重试；若仍出现请反馈。原始错误：${message}`;
        return error;
    }
    if (TOOL_HISTORY_ERROR.test(message)) {
        error.code = 'AI_TOOL_HISTORY_INVALID';
        error.message = `模型拒绝了本次工具调用历史的顺序（模型本身支持工具调用）。请点「新对话」后重试；若仍出现请反馈。原始错误：${message}`;
        return error;
    }
    if (TOOLS_UNSUPPORTED_ERROR.test(message)) {
        error.code = 'AI_TOOLS_UNSUPPORTED';
        error.message = `当前模型或网关不支持工具调用（function calling），请在模型选择中切换支持工具调用的模型。原始错误：${message}`;
    }
    return error;
}

function extractGeminiText(data) {
    const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    return Array.isArray(parts) ? parts.map(part => part.text || '').join('').trim() : '';
}

function extractGeminiDeltaText(data) {
    const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    return Array.isArray(parts) ? parts.map(part => part.thought ? '' : part.text || '').join('') : '';
}

// includeThoughts 时 Gemini 把思考摘要放在 thought=true 的部件里
function extractGeminiThoughtText(data) {
    const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    return Array.isArray(parts) ? parts.map(part => part.thought ? part.text || '' : '').join('') : '';
}

function extractAnthropicText(data) {
    const parts = Array.isArray(data && data.content) ? data.content : [];
    return parts.map(part => part && part.type === 'text' ? part.text || '' : '').join('').trim();
}

function stripReasoningText(value) {
    let text = String(value || '');
    if (!text) return '';

    text = text.replace(/^\s*(AI|Assistant|助手)?\s*(?=<think\b)/i, '');
    text = text.replace(/<think(?:ing)?\b[^>]*>[\s\S]*?<\/think(?:ing)?>/gi, '');
    text = text.replace(/<reasoning\b[^>]*>[\s\S]*?<\/reasoning>/gi, '');

    // 对话模板已经替模型写好了开头的 <think>（DeepSeek-R1 / Qwen 等常见），正文里只剩一个收尾标签：标签之前全是思考
    const orphanClose = text.match(/<\/think(?:ing)?>/i);
    if (orphanClose && !/<think(?:ing)?\b[^>]*>/i.test(text.slice(0, orphanClose.index))) text = text.slice(orphanClose.index + orphanClose[0].length);

    const openThink = text.search(/<think(?:ing)?\b[^>]*>/i);
    if (openThink >= 0) {
        const afterOpen = text.slice(openThink).replace(/^<think(?:ing)?\b[^>]*>/i, '');
        const markers = [
            /\n\s*(?:最终答案|答案|总结|结论|回复|输出)\s*[:：]\s*/i,
            /\n\s*(?:Final Answer|Answer|Response|Summary)\s*[:：]\s*/i,
            /\n\s*<\/think(?:ing)?>\s*/i
        ];
        let best = -1;
        let bestLength = 0;
        markers.forEach(marker => {
            const match = afterOpen.match(marker);
            if (match && (best === -1 || match.index < best)) {
                best = match.index;
                bestLength = match[0].length;
            }
        });
        text = best >= 0 ? afterOpen.slice(best + bestLength) : '';
    }

    text = text
        .replace(/^\s*(?:最终答案|答案|总结|结论|回复|输出|Final Answer|Answer|Response|Summary)\s*[:：]\s*/i, '')
        .trim();
    return text;
}

function isJsonMode(options = {}) {
    return options.responseMimeType === 'application/json' || options.json === true;
}

function isGeminiThinkingCapable(model = '') {
    const m = String(model || '').toLowerCase();
    if (/gemini-1\./i.test(m)) return false;
    return /gemini-(?:2\.|[3-9]\.|\d{2,}\.|.*thinking)/i.test(m);
}

async function parseErrorResponse(res, { toolsSent = false, endpoint = '' } = {}) {
    let body = '';
    try {
        body = await res.text();
    } catch (_err) {}
    const error = new Error(buildProviderErrorMessage(res, body, endpoint));
    attachHttpResponseMeta(error, { res, rawBody: body, endpoint });
    throw markToolsUnsupported(error, toolsSent);
}

function buildProviderErrorMessage(res, body = '', endpoint = '') {
    const contentType = res && res.headers && res.headers.get ? String(res.headers.get('content-type') || '') : '';
    const text = String(body || '').trim();
    const preview = text.replace(/\s+/g, ' ').slice(0, 220);
    const displayUrl = sanitizeEndpointUrl(res?.url || endpoint || '') || '未知地址';
    if (/<!doctype|<html/i.test(text) || contentType.includes('text/html')) {
        return `AI 接口返回了 HTML 页面，不是 JSON。通常是供应商协议或 API URL 配错：当前请求到 ${displayUrl}，请检查是否应选择 OpenAI Compatible，并填写正确的 /v1 基地址。返回片段：${preview}`;
    }
    return `AI provider request failed (${res.status}): ${preview}`;
}

function assertValidGatewayEnvelope(data, rawText, { res, endpoint = '' } = {}) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const hasChoices = Array.isArray(data.choices);
    const hasStandardPayload = hasChoices || Array.isArray(data.candidates) || Array.isArray(data.content);
    if (hasStandardPayload) return;
    if (data.error || Number(data.code) >= 400 || Number(data.status) >= 400 || (data.msg && !data.id) || (data.base_resp && Number(data.base_resp.status_code) > 0)) {
        const error = new Error(buildProviderErrorMessage(res, rawText, endpoint));
        attachHttpResponseMeta(error, { res, rawBody: rawText, endpoint });
        error.status = 502;
        error.statusCode = 502;
        throw error;
    }
}

async function readProviderJson(res, { endpoint = '' } = {}) {
    const text = await res.text();
    const contentType = String(res.headers.get('content-type') || '');
    if (/<!doctype|<html/i.test(text) || contentType.includes('text/html')) {
        const error = new Error(buildProviderErrorMessage(res, text, endpoint));
        attachHttpResponseMeta(error, { res, rawBody: text, endpoint });
        throw error;
    }
    try {
        const parsed = JSON.parse(text);
        assertValidGatewayEnvelope(parsed, text, { res, endpoint });
        return parsed;
    } catch (err) {
        if (err && err.rawBody !== undefined) throw err;
        const error = new Error(`AI 接口返回内容不是合法 JSON。请检查供应商协议/API URL/模型名称。返回片段：${text.replace(/\s+/g, ' ').slice(0, 220)}`);
        attachHttpResponseMeta(error, { res, rawBody: text, endpoint });
        throw error;
    }
}

function extractSseBlockData(block) {
    return String(block || '').split(/\r?\n/)
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart())
        .join('\n');
}

async function readSseResponse(res, onData) {
    if (!res.body || typeof res.body.getReader !== 'function') {
        const error = new Error('AI provider did not return a readable stream');
        error.code = 'AI_STREAM_UNSUPPORTED';
        throw error;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const consumeBlock = block => {
        const data = extractSseBlockData(block);
        if (data) onData(data);
    };
    try {
        while (true) {
            const { value, done } = await reader.read();
            buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
            const blocks = buffer.split(/\r?\n\r?\n/);
            buffer = blocks.pop() || '';
            blocks.forEach(consumeBlock);
            if (done) break;
        }
        if (buffer.trim()) consumeBlock(buffer);
    } finally {
        reader.releaseLock();
    }
}

function createOpenAiSseReducer({ onDelta = null, onReasoning = null } = {}) {
    let text = '';
    let reasoning = '';
    let finishReason = '';
    let usage = {};
    let streamErrorPayload = null;
    const toolCallAccumulator = createOpenAiToolCallAccumulator();
    const splitter = (onReasoning && typeof onDelta === 'function') ? createThinkSplitter(onDelta, onReasoning) : null;
    return {
        pushPayload(payload) {
            if (payload === '[DONE]') return;
            let data;
            try { data = JSON.parse(payload); } catch (_error) { return; }
            if (data && data.error && !Array.isArray(data.choices)) streamErrorPayload = data;
            if (data && data.usage) usage = data.usage;
            const choice = data && data.choices && data.choices[0];
            if (choice && choice.finish_reason) finishReason = String(choice.finish_reason);
            if (choice && choice.delta && choice.delta.tool_calls) toolCallAccumulator.push(choice.delta.tool_calls);
            const thought = openAiDeltaReasoning(choice && choice.delta);
            if (thought) {
                reasoning += thought;
                if (typeof onReasoning === 'function') onReasoning(thought);
            }
            const delta = openAiDeltaText(choice && choice.delta);
            if (delta) {
                text += delta;
                if (splitter) splitter.push(delta);
                else if (typeof onDelta === 'function') onDelta(delta);
            }
        },
        finish() {
            splitter?.flush();
            return {
                text,
                reasoning,
                finishReason,
                usage,
                toolCalls: toolCallAccumulator.finish(),
                streamErrorPayload
            };
        }
    };
}

async function parseOpenAiBufferedOrSse(res, { endpoint = '' } = {}) {
    const rawText = await res.text();
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (/<!doctype|<html/i.test(rawText) || contentType.includes('text/html')) {
        const error = new Error(buildProviderErrorMessage(res, rawText, endpoint));
        attachHttpResponseMeta(error, { res, rawBody: rawText, endpoint });
        throw error;
    }
    const looksLikeSse = contentType.includes('text/event-stream')
        || (/^\s*data:\s*(?:\{|\[DONE\])/m.test(rawText) && !/^\s*\{/.test(rawText));
    if (looksLikeSse) {
        const reducer = createOpenAiSseReducer();
        for (const block of rawText.split(/\r?\n\r?\n/)) {
            const payload = extractSseBlockData(block);
            if (payload) reducer.pushPayload(payload);
        }
        const sse = reducer.finish();
        if (sse.streamErrorPayload && !sse.text && !sse.reasoning && !sse.toolCalls.length) {
            const error = new Error(buildProviderErrorMessage(res, rawText, endpoint));
            attachHttpResponseMeta(error, { res, rawBody: rawText, endpoint });
            error.status = 502;
            error.statusCode = 502;
            throw error;
        }
        return { kind: 'sse', ...sse, rawText };
    }
    try {
        const data = JSON.parse(rawText);
        assertValidGatewayEnvelope(data, rawText, { res, endpoint });
        return { kind: 'json', data, rawText };
    } catch (err) {
        if (err && err.rawBody !== undefined) throw err;
        const error = new Error(`AI 接口返回内容不是合法 JSON。请检查供应商协议/API URL/模型名称。返回片段：${rawText.replace(/\s+/g, ' ').slice(0, 220)}`);
        attachHttpResponseMeta(error, { res, rawBody: rawText, endpoint });
        throw error;
    }
}

// 推理模型的思考内容：DeepSeek / Qwen 等的 reasoning_content、OpenRouter 的 reasoning、MiniMax reasoning_split 的 reasoning_details
function openAiDeltaReasoning(delta) {
    if (!delta) return '';
    for (const key of ['reasoning_content', 'reasoning', 'thinking', 'thought']) if (typeof delta[key] === 'string' && delta[key]) return delta[key];
    if (Array.isArray(delta.reasoning_details)) return delta.reasoning_details.map(item => item && typeof item.text === 'string' ? item.text : '').join('');
    return '';
}

const TRUNCATED_FINISH_RE = /^(length|max_tokens|max_output_tokens)$/i;
const REASONING_RETRY_TOKENS = 8192;
const reasoningSplitSeen = new Set(); // 已确认会把思考和正文分开返回的「地址|模型」
const reasoningHungry = new Set(); // 曾把输出上限全花在思考上的「地址|模型」：之后的请求直接用放宽后的上限，不再每次白等一轮

/**
 * 正文为空、只有思考内容时怎么办。
 * - 被输出上限截断：思考还没写完，绝不能当正文（否则续写会接着思考往下写），交给上层调高上限重试；
 * - 这个模型之前正常分开返回过思考和正文：这次就是没作答，同样返回空，由上层提示它继续；
 * - 其余情况（网关的推理解析配置不对，把整段回答都归进了思考字段）：把它当正文，保证这类部署能用。
 */
function settleReasoningOnly(key, { text, reasoning, toolCalls, finishReason }) {
    if (text) {
        if (reasoning) reasoningSplitSeen.add(key);
        return { text, reasoningOnly: false };
    }
    if (!reasoning || (toolCalls && toolCalls.length)) return { text: '', reasoningOnly: false };
    if (TRUNCATED_FINISH_RE.test(String(finishReason || '')) || reasoningSplitSeen.has(key)) return { text: '', reasoningOnly: true };
    return { text: stripReasoningText(reasoning), reasoningOnly: false };
}

/**
 * 流式输出里直接写在正文中的 <think>…</think>：思考部分交给 onReasoning，其余照常输出。
 * 标签可能被切在两个分片之间，未确定的尾部先留着等下一片。最终文本仍由 stripReasoningText 统一清理。
 */
function createThinkSplitter(onText, onReasoning) {
    let buffer = '';
    let inThink = false;
    const OPEN = /<think(?:ing)?\b[^>]*>/i;
    const CLOSE = /<\/think(?:ing)?>/i;
    const pendingTag = text => {
        const at = text.lastIndexOf('<');
        return at >= 0 && at > text.length - 12 && !text.slice(at).includes('>') ? at : -1;
    };
    const drain = final => {
        for (;;) {
            const match = buffer.match(inThink ? CLOSE : OPEN);
            if (match) {
                const before = buffer.slice(0, match.index);
                if (before) (inThink ? onReasoning : onText)(before);
                buffer = buffer.slice(match.index + match[0].length);
                inThink = !inThink;
                continue;
            }
            const hold = final ? -1 : pendingTag(buffer);
            const ready = hold >= 0 ? buffer.slice(0, hold) : buffer;
            if (ready) (inThink ? onReasoning : onText)(ready);
            buffer = hold >= 0 ? buffer.slice(hold) : '';
            return;
        }
    };
    return { push(chunk) { buffer += String(chunk || ''); drain(false); }, flush() { drain(true); } };
}

function openAiDeltaText(delta) {
    const content = delta && delta.content;
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.map(item => typeof item === 'string' ? item : (item && (item.text || item.content) || '')).join('');
}

// 统一各家用量口径：promptTokens 始终是本次请求实际送进模型的全部输入（含缓存命中），
// cachedTokens 是其中命中缓存的部分；Anthropic 的 input_tokens 不含缓存读写，需要加回。
// billablePromptTokens 沿用各家原先的计费口径，费用估算不因缓存统计而变化。
function usageFromOpenAi(usage = {}) {
    const promptTokens = Number(usage.prompt_tokens || 0);
    const outputTokens = Number(usage.completion_tokens || 0);
    return {
        promptTokens,
        outputTokens,
        totalTokens: Number(usage.total_tokens || 0) || promptTokens + outputTokens,
        cachedTokens: Number(usage.prompt_tokens_details?.cached_tokens || usage.prompt_cache_hit_tokens || usage.cached_tokens || 0),
        cacheWriteTokens: 0,
        reasoningTokens: Number(usage.completion_tokens_details?.reasoning_tokens || 0),
        billablePromptTokens: promptTokens
    };
}

function usageFromGemini(usage = {}) {
    const promptTokens = Number(usage.promptTokenCount || 0);
    return {
        promptTokens,
        outputTokens: Number(usage.candidatesTokenCount || 0),
        totalTokens: Number(usage.totalTokenCount || 0),
        cachedTokens: Number(usage.cachedContentTokenCount || 0),
        cacheWriteTokens: 0,
        reasoningTokens: Number(usage.thoughtsTokenCount || 0),
        billablePromptTokens: promptTokens
    };
}

function usageFromAnthropic(usage = {}) {
    const input = Number(usage.input_tokens || 0);
    const cachedTokens = Number(usage.cache_read_input_tokens || 0);
    const cacheWriteTokens = Number(usage.cache_creation_input_tokens || 0);
    const promptTokens = input + cachedTokens + cacheWriteTokens;
    const outputTokens = Number(usage.output_tokens || 0);
    return { promptTokens, outputTokens, totalTokens: promptTokens + outputTokens, cachedTokens, cacheWriteTokens, reasoningTokens: 0, billablePromptTokens: input };
}

function assertStreamProducedText(text, toolCalls = []) {
    if (String(text || '') || (Array.isArray(toolCalls) && toolCalls.length)) return;
    const error = new Error('AI provider accepted the request but did not return streamed text');
    error.code = 'AI_STREAM_UNSUPPORTED';
    throw error;
}

class AiProviderClient {
    constructor(settings = {}) {
        this.settings = settings;
        this.provider = normalizeProvider(settings.provider);
        this.baseUrl = getBaseUrl(settings);
        this.apiKey = settings.apiKey || '';
        const defaultModels = {
            gemini: 'gemini-2.5-flash',
            openai: 'gpt-4o-mini',
            anthropic: 'claude-3-5-sonnet-latest',
            minimax: 'MiniMax-M2.7-highspeed',
            'openai-compatible': 'gpt-4o-mini'
        };
        this.model = settings.model || defaultModels[this.provider];
        this.anthropicAuthType = settings.anthropicAuthType === 'ANTHROPIC_API_KEY' ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN';
        const rawAuthMode = String(settings.authMode || '').trim().toLowerCase();
        if (VALID_AUTH_MODES.has(rawAuthMode)) {
            this.authMode = rawAuthMode;
        } else if (this.provider === 'anthropic' && this.anthropicAuthType === 'ANTHROPIC_API_KEY') {
            this.authMode = 'x-api-key';
        } else if (this.provider === 'gemini') {
            this.authMode = 'x-goog-api-key';
        } else {
            this.authMode = 'bearer';
        }
        this.customAuthHeader = String(settings.customAuthHeader || '').trim();
        this.verifySsl = settings.verifySsl === true;
        this.customHeaders = settings.headers && typeof settings.headers === 'object' && !Array.isArray(settings.headers) ? settings.headers : {};
        this.extraBody = (settings.extraBody && typeof settings.extraBody === 'object' && !Array.isArray(settings.extraBody))
            ? settings.extraBody
            : ((settings.extra_body && typeof settings.extra_body === 'object' && !Array.isArray(settings.extra_body)) ? settings.extra_body : {});
        this.usesMiniMaxProtocol = this.provider === 'minimax'
            || (this.provider === 'openai-compatible' && (/minimax/i.test(this.baseUrl) || /^MiniMax-/i.test(this.model)));
        this.isAscendMediaHost = isAscendHost(this.baseUrl);
        this.ascendSessionId = `dragon-${crypto.randomUUID()}`;
        this.reasoningKey = `${this.baseUrl}|${this.model}`;
    }

    async fetchUpstream(url, init) {
        const headerSecrets = Object.values(this.customHeaders || {}).filter(v => typeof v === 'string' && v.trim().length >= 4);
        const safeEndpoint = sanitizeEndpointUrl(url, [this.apiKey, ...headerSecrets]);
        try {
            if (desktopUpstreamFetch && /^https?:/i.test(String(url))) {
                return await desktopUpstreamFetch(url, init, { verifySsl: this.verifySsl === true });
            }
            if (this.verifySsl === false && /^https:/i.test(String(url)) && global.fetch === NATIVE_FETCH) {
                return await httpsInsecureFetch(url, init);
            }
            return await fetch(url, init);
        } catch (err) {
            if (err && typeof err === 'object') {
                err.endpoint = err.endpoint || safeEndpoint;
                err.provider = err.provider || this.provider;
                err.model = err.model || this.model;
                if (!err.causeCode && err.cause && typeof err.cause === 'object') {
                    err.causeCode = String(err.cause.code || '');
                    err.causeMessage = String(err.cause.message || '');
                } else if (!err.causeCode && err.code) {
                    err.causeCode = String(err.code);
                    err.causeMessage = String(err.message || '');
                }
            }
            throw err;
        }
    }

    buildAuthHeaders(baseHeaders = {}) {
        const headers = { ...baseHeaders };
        const key = String(this.apiKey || '').trim();
        if (this.authMode === 'none' || !key) return headers;
        if (this.authMode === 'bearer') {
            headers['Authorization'] = `Bearer ${key}`;
        } else if (this.authMode === 'x-api-key') {
            headers['x-api-key'] = key;
        } else if (this.authMode === 'api-key') {
            headers['api-key'] = key;
        } else if (this.authMode === 'x-goog-api-key') {
            headers['x-goog-api-key'] = key;
        } else if (this.authMode === 'custom') {
            const name = String(this.customAuthHeader || '').trim();
            if (name) headers[name] = key;
        }
        return headers;
    }

    buildOpenAiBody({ messages, systemInstruction, maxOutputTokens, temperature, responseMimeType, json, tools, toolChoice, stream = false } = {}) {
        const isReasoning = /^(o[13]|kimi-k3)/i.test(this.model) || /tokenhub\.tencentmaas\.com/i.test(this.baseUrl);
        const resolvedMaxTokens = Math.round(Number(maxOutputTokens || this.settings.maxOutputTokens || 2048));
        const body = {
            model: this.model,
            messages: toOpenAiMessages(messages, systemInstruction, { model: this.model }),
            max_tokens: isReasoning ? Math.max(resolvedMaxTokens, 512) : resolvedMaxTokens,
            temperature: isReasoning ? 1 : Number(temperature ?? this.settings.temperature ?? 0.7),
            stream: Boolean(stream)
        };
        if (stream && this.provider === 'openai') body.stream_options = { include_usage: true };
        if (!stream && isJsonMode({ responseMimeType, json })) body.response_format = { type: 'json_object' };
        const openAiTools = toOpenAiTools(tools);
        if (openAiTools.length) {
            body.tools = openAiTools;
            body.tool_choice = toolChoice === 'none' ? 'none' : 'auto';
        }
        return { body, openAiTools };
    }

    applyExtraHeaders(baseHeaders = {}) {
        const headers = { ...baseHeaders };
        const forbidden = new Set(['host', 'content-length', 'transfer-encoding', 'connection']);
        for (const [k, v] of Object.entries(this.customHeaders || {})) {
            if (!k || forbidden.has(k.toLowerCase())) continue;
            if (v === null || v === undefined) {
                delete headers[k];
            } else {
                headers[k] = String(v);
            }
        }
        return headers;
    }

    applyExtraBody(baseBody = {}) {
        if (!this.extraBody || typeof this.extraBody !== 'object' || Array.isArray(this.extraBody) || !Object.keys(this.extraBody).length) {
            return baseBody;
        }
        const out = { ...baseBody };
        for (const [k, v] of Object.entries(this.extraBody)) {
            if (v === null) {
                delete out[k];
            } else if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
                out[k] = { ...out[k], ...v };
                for (const [subKey, subVal] of Object.entries(out[k])) {
                    if (subVal === null) delete out[k][subKey];
                }
            } else {
                out[k] = v;
            }
        }
        return out;
    }

    getAnthropicHeaders(isStream = false) {
        const headers = {
            'Content-Type': 'application/json',
            'anthropic-version': '2023-06-01'
        };
        if (isStream) headers['Accept'] = 'text/event-stream';
        return this.buildAuthHeaders(headers);
    }

    async generateText({ prompt, systemInstruction = '', messages = null, maxOutputTokens, temperature, responseMimeType, json, thinkingBudget, onRetry, onDelta, onReasoning, signal, tools = null, toolChoice } = {}) {
        const headerSecrets = Object.values(this.customHeaders).filter(v => typeof v === 'string' && v.trim().length >= 4);
        const protection = { secrets: [this.apiKey, ...headerSecrets].filter(Boolean) };
        systemInstruction = redactText(systemInstruction, protection);
        const finalMessages = redactValue(messages ? normalizeMessages(messages) : [{ role: 'user', content: String(prompt || '') }], protection);
        if(finalMessages.some(message=>message.audio?.length)&&this.provider!=='gemini')throw Object.assign(new Error('当前供应商不支持此音频输入'),{code:'AI_SPEECH_UNSUPPORTED'});
        const finalTools = normalizeTools(tools);
        const toolOptions = finalTools.length ? { tools: finalTools, toolChoice } : {};
        const regularRequest = async () => {
            if (this.usesMiniMaxProtocol) {
                return this.generateMiniMax({ messages: finalMessages, systemInstruction, maxOutputTokens, temperature, onRetry, signal, ...toolOptions });
            }
            if (this.provider === 'openai' || this.provider === 'openai-compatible') {
                try {
                    return await this.generateOpenAi({ messages: finalMessages, systemInstruction, maxOutputTokens, temperature, responseMimeType, json, signal, ...toolOptions });
                } catch (error) {
                    const status = Number(error && (error.status || error.statusCode));
                    const streamRequired = !signal?.aborted && !['AI_TOOLS_UNSUPPORTED', 'AI_TOOL_SIGNATURE_MISSING', 'AI_TOOL_HISTORY_INVALID'].includes(error?.code)
                        && [400, 422].includes(status)
                        && /only support(?:s)? stream|stream(?:ing)?\s+(?:is\s+)?(?:required|mandatory|only)|must be stream|stream\s*=\s*true/i.test(String(error?.message || error?.rawBody || ''));
                    if (!streamRequired) throw error;
                    return this.generateOpenAiStream({ messages: finalMessages, systemInstruction, maxOutputTokens, temperature, onDelta: () => {}, signal, ...toolOptions });
                }
            }
            if (this.provider === 'anthropic') {
                return this.generateAnthropic({ messages: finalMessages, systemInstruction, maxOutputTokens, temperature, signal, ...toolOptions });
            }
            return this.generateGemini({ messages: finalMessages, systemInstruction, maxOutputTokens, temperature, responseMimeType, json, thinkingBudget, signal, ...toolOptions });
        };
        const wantsStream = typeof onDelta === 'function' && !isJsonMode({ responseMimeType, json });
        const attempt = async () => {
            let result;
            if (wantsStream) {
                let emitted = false;
                const emit = delta => {
                    const text = String(delta || '');
                    if (!text) return;
                    emitted = true;
                    onDelta(text);
                };
                try {
                    // 思考内容只用于界面展示，不计入 emitted（不影响失败回退与自动切换判断）
                    const reasoning = typeof onReasoning === 'function' ? delta => { const text = String(delta || ''); if (text) onReasoning(text); } : null;
                    if (this.usesMiniMaxProtocol) {
                        result = await this.generateMiniMaxStream({ messages: finalMessages, systemInstruction, maxOutputTokens, temperature, onDelta: emit, onReasoning: reasoning, signal, ...toolOptions });
                    } else if (this.provider === 'openai' || this.provider === 'openai-compatible') {
                        result = await this.generateOpenAiStream({ messages: finalMessages, systemInstruction, maxOutputTokens, temperature, onDelta: emit, onReasoning: reasoning, signal, ...toolOptions });
                    } else if (this.provider === 'anthropic') {
                        result = await this.generateAnthropicStream({ messages: finalMessages, systemInstruction, maxOutputTokens, temperature, onDelta: emit, onReasoning: reasoning, signal, ...toolOptions });
                    } else {
                        result = await this.generateGeminiStream({ messages: finalMessages, systemInstruction, maxOutputTokens, temperature, thinkingBudget, onDelta: emit, onReasoning: reasoning, signal, ...toolOptions });
                    }
                } catch (error) {
                    const status = Number(error && (error.status || error.statusCode));
                    const canFallback = !emitted && !signal?.aborted && !['AI_TOOLS_UNSUPPORTED', 'AI_TOOL_SIGNATURE_MISSING', 'AI_TOOL_HISTORY_INVALID'].includes(error?.code)
                        && ([400, 404, 405, 415, 422, 501].includes(status) || error?.code === 'AI_STREAM_UNSUPPORTED');
                    if (!canFallback) throw error;
                    console.warn(`[AI] ${this.provider} stream unavailable; falling back to buffered response: ${redactText(error.message, protection)}`);
                    result = await regularRequest();
                    emit(result.text);
                }
            } else {
                result = await regularRequest();
            }
            return result;
        };
        const recordUsage = async result => {
            try {
                const usage = result?.usage || {};
                const promptTokens = Number(usage.promptTokens || 0);
                const outputTokens = Number(usage.outputTokens || 0);
                const totalTokens = Number(usage.totalTokens || 0) || promptTokens + outputTokens;
                const billablePromptTokens = Number(usage.billablePromptTokens ?? promptTokens);
                const costUsd = (
                    billablePromptTokens * Number(this.settings.inputCostPerMillionUsd || 0) +
                    outputTokens * Number(this.settings.outputCostPerMillionUsd || 0)
                ) / 1000000;
                await aiUsageRepo.recordUsage({
                    promptTokens,
                    outputTokens,
                    totalTokens,
                    costUsd,
                    costCny: costUsd * Number(this.settings.usdToCny || 0),
                    provider: this.provider,
                    model: this.model,
                    profileId: this.settings.profileId,
                    profileName: this.settings.profileName
                });
            } catch (usageErr) {
                console.warn('[AI] failed to record provider usage:', usageErr.message || usageErr);
            }
        };
        const configuredLimit = Math.round(Number(maxOutputTokens || this.settings.maxOutputTokens || 2048));
        if (reasoningHungry.has(this.reasoningKey) && configuredLimit < REASONING_RETRY_TOKENS) maxOutputTokens = REASONING_RETRY_TOKENS;
        let result = await attempt();
        // 思考把输出上限用完、正文一个字没写：调高上限重试一次，所有调用方（对话、标题、摘要、智能体）都不必各自处理
        if (result?.reasoningOnly && TRUNCATED_FINISH_RE.test(String(result.finishReason || '')) && !this.usesMiniMaxProtocol && !signal?.aborted
            && Math.round(Number(maxOutputTokens || this.settings.maxOutputTokens || 2048)) < REASONING_RETRY_TOKENS) {
            reasoningHungry.add(this.reasoningKey);
            await recordUsage(result);
            maxOutputTokens = REASONING_RETRY_TOKENS;
            result = await attempt();
        }
        await recordUsage(result);
        if (!Array.isArray(result.toolCalls)) result.toolCalls = [];
        // 工具循环需要在后续步骤固定到实际成功的供应商客户端（AutoSwitch 可能切换过）。
        result.providerClient = this;
        return result;
    }

    async generateChat({ messages, systemInstruction = '', maxOutputTokens, temperature, responseMimeType, json, thinkingBudget, onDelta, onReasoning, signal, tools, toolChoice } = {}) {
        return this.generateText({ messages, systemInstruction, maxOutputTokens, temperature, responseMimeType, json, thinkingBudget, onDelta, onReasoning, signal, tools, toolChoice });
    }

    // Image generation with Gemini, Ascend 01 async /v1/videos, or OpenAI-compatible /images/generations.
    // Returns { images: [{ mimeType, data }], text, usage }.
    async generateImage({ prompt, images = [], aspectRatio = '', n = 1, size = '', seed, negativePrompt = '', signal, pollIntervalMs, timeoutMs } = {}) {
        if (this.isAscendMediaHost && this.provider !== 'gemini' && this.provider !== 'anthropic') {
            return this.generateAscendImage({ prompt, images, aspectRatio, n, size, seed, negativePrompt, signal, pollIntervalMs, timeoutMs });
        }
        if (this.provider === 'openai' || this.provider === 'openai-compatible') {
            return this.generateOpenAiImage({ prompt, aspectRatio, signal });
        }
        if (this.provider !== 'gemini') {
            const error = new Error(`绘图模型目前支持 Gemini 与 OpenAI 兼容图片模型；当前方案是 ${this.provider}`);
            error.status = 400;
            throw error;
        }
        const url = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`;
        const safeEndpoint = sanitizeEndpointUrl(url, [this.apiKey]);
        const parts = [...images.filter(image => image && image.data && /^image\//.test(image.mimeType)).slice(0, 4).map(image => ({ inlineData: { mimeType: image.mimeType, data: image.data } })), { text: String(prompt || '') }];
        const request = withRatio => this.fetchUpstream(url, {
            method: 'POST',
            headers: this.applyExtraHeaders(this.buildAuthHeaders({ 'Content-Type': 'application/json' })),
            body: JSON.stringify(this.applyExtraBody({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], ...(withRatio && aspectRatio ? { imageConfig: { aspectRatio } } : {}) } })),
            signal
        });
        let res = await request(true);
        // Older image models reject imageConfig; the ratio then only lives in the prompt.
        if (res.status === 400 && aspectRatio) res = await request(false);
        if (!res.ok) await parseErrorResponse(res, { endpoint: safeEndpoint });
        const data = await readProviderJson(res, { endpoint: safeEndpoint });
        const out = (data.candidates?.[0]?.content?.parts || []);
        const usage = data.usageMetadata || {};
        return {
            images: out.filter(part => part.inlineData?.data).map(part => ({ mimeType: part.inlineData.mimeType || 'image/png', data: part.inlineData.data })),
            text: out.filter(part => part.text).map(part => part.text).join('\n').trim(),
            usage: { promptTokens: usage.promptTokenCount || 0, outputTokens: usage.candidatesTokenCount || 0, totalTokens: usage.totalTokenCount || 0 },
            finishReason: String(data.candidates?.[0]?.finishReason || '')
        };
    }

    async generateOpenAiImage({ prompt, aspectRatio = '', signal } = {}) {
        const url = `${this.baseUrl}/images/generations`;
        const safeEndpoint = sanitizeEndpointUrl(url, [this.apiKey]);
        const ratioSizes = {
            '1:1': '1024x1024',
            '16:9': '1344x768',
            '9:16': '768x1344',
            '4:3': '1152x896',
            '3:4': '896x1152'
        };
        const size = ratioSizes[String(aspectRatio || '').trim()] || '1024x1024';
        const request = (options = { responseFormat: true, includeSize: true }) => this.fetchUpstream(url, {
            method: 'POST',
            headers: this.applyExtraHeaders(this.buildAuthHeaders({ 'Content-Type': 'application/json' })),
            body: JSON.stringify(this.applyExtraBody({
                model: this.model,
                prompt: String(prompt || ''),
                n: 1,
                ...(options.includeSize ? { size } : {}),
                ...(options.responseFormat ? { response_format: 'b64_json' } : {})
            })),
            signal
        });
        let res = await request({ responseFormat: true, includeSize: true });
        if (res.status === 400) {
            res = await request({ responseFormat: false, includeSize: false });
        }
        if (!res.ok) await parseErrorResponse(res, { endpoint: safeEndpoint });
        const data = await readProviderJson(res, { endpoint: safeEndpoint });
        const items = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.images) ? data.images : []);
        const imagesOut = [];
        for (const item of items) {
            if (!item) continue;
            if (item.b64_json) {
                const rawB64 = String(item.b64_json);
                const dataUrlMatch = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(rawB64);
                imagesOut.push(dataUrlMatch
                    ? { mimeType: dataUrlMatch[1], data: dataUrlMatch[2] }
                    : { mimeType: 'image/png', data: rawB64 });
            } else if (item.url) {
                const imgUrl = String(item.url);
                const dataUrlMatch = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(imgUrl);
                if (dataUrlMatch) {
                    imagesOut.push({ mimeType: dataUrlMatch[1], data: dataUrlMatch[2] });
                } else if (/^https?:\/\//i.test(imgUrl)) {
                    const imgRes = await this.fetchUpstream(imgUrl, { method: 'GET', signal });
                    if (imgRes.ok) {
                        const buf = Buffer.from(await imgRes.arrayBuffer());
                        const mime = (imgRes.headers.get('content-type') || 'image/png').split(';')[0].trim();
                        imagesOut.push({ mimeType: mime.startsWith('image/') ? mime : 'image/png', data: buf.toString('base64') });
                    }
                }
            }
        }
        const usage = data.usage || {};
        return {
            images: imagesOut,
            text: items.map(item => item?.revised_prompt || '').filter(Boolean).join('\n').trim(),
            usage: {
                promptTokens: usage.input_tokens || usage.prompt_tokens || 0,
                outputTokens: usage.output_tokens || usage.completion_tokens || 0,
                totalTokens: usage.total_tokens || 0
            },
            finishReason: 'stop',
            endpoint: safeEndpoint
        };
    }

    buildAscendHeaders(extra = {}) {
        return this.applyExtraHeaders(this.buildAuthHeaders({
            'X-Session': this.ascendSessionId,
            ...extra
        }));
    }

    // Ascend 01 Platform (/v1/videos) lightweight connectivity probe:
    // 1) GET /v1/models verifies token validity
    // 2) POST /v1/videos/__probe__ verifies async image/video channel permission without incurring generation cost
    async probeAscendMedia({ signal } = {}) {
        const root = getAscendApiRoot(this.baseUrl);
        const modelsUrl = `${root}/models`;
        const safeModelsEndpoint = sanitizeEndpointUrl(modelsUrl, [this.apiKey]);
        const modelsRes = await this.fetchUpstream(modelsUrl, {
            method: 'GET',
            headers: this.buildAscendHeaders(),
            signal
        });
        if (!modelsRes.ok) await parseErrorResponse(modelsRes, { endpoint: safeModelsEndpoint });
        let modelListed = null;
        try {
            const modelsData = await readProviderJson(modelsRes, { endpoint: safeModelsEndpoint });
            const list = Array.isArray(modelsData?.data) ? modelsData.data : (Array.isArray(modelsData?.models) ? modelsData.models : []);
            if (list.length) {
                modelListed = list.some(item => String(item?.id || item?.name || item || '').trim().toLowerCase() === String(this.model || '').trim().toLowerCase());
            }
        } catch {
            // /v1/models returned HTTP 200 without standard JSON list; continue to __probe__
        }

        const probeUrl = `${root}/videos/__probe__`;
        const safeProbeEndpoint = sanitizeEndpointUrl(probeUrl, [this.apiKey]);
        const probeRes = await this.fetchUpstream(probeUrl, {
            method: 'POST',
            headers: this.buildAscendHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(this.applyExtraBody({ model: this.model })),
            signal
        });

        if (probeRes.status === 404 || probeRes.status === 405) {
            return {
                ok: true,
                text: `令牌已验证。通道探测接口返回 HTTP ${probeRes.status}，模型 ${this.model} 的生成能力尚未验证。`,
                endpoint: safeProbeEndpoint,
                usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0 },
                finishReason: 'stop',
                raw: { modelsChecked: true, modelListed, probeSkippedStatus: probeRes.status }
            };
        }
        if (!probeRes.ok) await parseErrorResponse(probeRes, { endpoint: safeProbeEndpoint });

        let probeData = null;
        const rawProbeText = await probeRes.text().catch(() => '');
        if (rawProbeText.trim()) {
            try {
                probeData = JSON.parse(rawProbeText);
            } catch {
                probeData = { raw: rawProbeText.slice(0, 500) };
            }
        }
        if (probeData && typeof probeData === 'object' && (probeData.video_ok === false || probeData.verified === false)) {
            const err = new Error(probeData.message || probeData.error?.message || 'Token 无效或无权访问 01 平台图片/视频异步通道（请确认使用 default 分组令牌）');
            err.status = 403;
            err.statusCode = 403;
            err.upstreamStatus = probeRes.status;
            err.endpoint = safeProbeEndpoint;
            err.rawBody = rawProbeText;
            throw err;
        }
        return {
            ok: true,
            text: `01 平台 /v1/videos 通道探测已响应，尚未实际生成媒体（${this.model}）。`,
            endpoint: safeProbeEndpoint,
            usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0 },
            finishReason: 'stop',
            raw: { modelsChecked: true, modelListed, probe: probeData }
        };
    }

    // Ascend 01 Platform async media protocol:
    // POST /v1/videos (with image model e.g. qwen-image-2.1) -> poll GET /v1/tasks/{platform_id}
    // -> download GET /v1/tasks/{platform_id}/artifacts/{artifact_id}/content
    async generateAscendImage({ prompt, images = [], aspectRatio = '', n = 1, size = '', seed, negativePrompt = '', signal, pollIntervalMs = 2000, timeoutMs = 180000 } = {}) {
        const root = getAscendApiRoot(this.baseUrl);
        const submitUrl = `${root}/videos`;
        const safeSubmitEndpoint = sanitizeEndpointUrl(submitUrl, [this.apiKey]);
        const ratioSizes = {
            '1:1': '1024x1024',
            '16:9': '1344x768',
            '9:16': '768x1344',
            '4:3': '1152x896',
            '3:4': '896x1152'
        };
        const resolvedSize = String(size || '').trim() || ratioSizes[String(aspectRatio || '').trim()] || '1024x1024';
        const body = {
            model: this.model,
            prompt: String(prompt || ''),
            size: resolvedSize,
            n: Math.min(Math.max(Math.round(Number(n) || 1), 1), 4)
        };
        if (Number.isFinite(Number(seed)) && Number(seed) !== 0) body.seed = Number(seed);
        if (negativePrompt) body.negative_prompt = String(negativePrompt);
        const validImages = (Array.isArray(images) ? images : [])
            .filter(img => img && img.data && /^image\//.test(String(img.mimeType || '')))
            .slice(0, 6)
            .map(img => `data:${img.mimeType};base64,${img.data}`);
        if (validImages.length === 1) {
            body.image = validImages[0];
        } else if (validImages.length > 1) {
            body.image = validImages[0];
            body.reference_images = validImages;
        }

        const submitRes = await this.fetchUpstream(submitUrl, {
            method: 'POST',
            headers: this.buildAscendHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(this.applyExtraBody(body)),
            signal
        });
        if (!submitRes.ok) await parseErrorResponse(submitRes, { endpoint: safeSubmitEndpoint });
        const submitData = await readProviderJson(submitRes, { endpoint: safeSubmitEndpoint });
        const platformId = String(
            submitData?.platform_id || submitData?.id || submitData?.task_id
            || submitData?.data?.platform_id || submitData?.data?.id || ''
        ).trim();

        const extractInlineImages = items => {
            const out = [];
            for (const item of (Array.isArray(items) ? items : [])) {
                if (!item || typeof item !== 'object') continue;
                const rawB64 = item.b64_json || (typeof item.data === 'string' ? item.data : '');
                if (rawB64) {
                    const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(String(rawB64));
                    out.push(m ? { mimeType: m[1], data: m[2] } : { mimeType: item.mime_type || item.mimeType || 'image/png', data: String(rawB64) });
                } else if (typeof item.url === 'string' && /^data:image\//i.test(item.url)) {
                    const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(item.url);
                    if (m) out.push({ mimeType: m[1], data: m[2] });
                }
            }
            return out;
        };

        if (!platformId) {
            const immediate = extractInlineImages(submitData?.data || submitData?.images || submitData?.artifacts);
            if (immediate.length) {
                return {
                    images: immediate,
                    text: '',
                    usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0 },
                    finishReason: 'stop',
                    endpoint: safeSubmitEndpoint
                };
            }
            const err = new Error('01 平台 /v1/videos 未返回任务 ID（platform_id）');
            err.status = 502;
            err.statusCode = 502;
            err.endpoint = safeSubmitEndpoint;
            err.rawBody = JSON.stringify(submitData);
            throw err;
        }

        const taskUrl = `${root}/tasks/${encodeURIComponent(platformId)}`;
        const safeTaskEndpoint = sanitizeEndpointUrl(taskUrl, [this.apiKey]);
        const deadline = Date.now() + Math.max(5000, Number(timeoutMs) || 180000);
        const interval = Math.max(10, Number(pollIntervalMs) || 2000);
        let taskData = null;
        let lastStatus = 'queued';

        while (true) {
            if (signal?.aborted) {
                const abortErr = new Error('The operation was aborted.');
                abortErr.name = 'AbortError';
                throw abortErr;
            }
            const pollRes = await this.fetchUpstream(taskUrl, {
                method: 'GET',
                headers: this.buildAscendHeaders(),
                signal
            });
            if (!pollRes.ok) await parseErrorResponse(pollRes, { endpoint: safeTaskEndpoint });
            taskData = await readProviderJson(pollRes, { endpoint: safeTaskEndpoint });
            lastStatus = String(taskData?.status || taskData?.state || '').trim().toLowerCase();
            if (['completed', 'succeeded', 'success', 'done'].includes(lastStatus)) break;
            if (['failed', 'error', 'cancelled', 'canceled', 'timeout'].includes(lastStatus)) {
                const reason = String(taskData?.fail_reason || taskData?.error?.message || taskData?.error || taskData?.message || `任务状态 ${lastStatus}`).trim();
                const err = new Error(`01 平台生图任务失败：${reason}`);
                err.status = 502;
                err.statusCode = 502;
                err.endpoint = safeTaskEndpoint;
                err.rawBody = JSON.stringify(taskData);
                throw err;
            }
            if (Date.now() >= deadline) {
                const err = new Error(`01 平台生图任务轮询超时（任务 ${platformId}，当前状态 ${lastStatus || 'unknown'}）`);
                err.status = 504;
                err.statusCode = 504;
                err.endpoint = safeTaskEndpoint;
                err.rawBody = JSON.stringify(taskData);
                throw err;
            }
            await sleepWithSignal(interval, signal);
        }

        const artifacts = Array.isArray(taskData?.artifacts)
            ? taskData.artifacts
            : (Array.isArray(taskData?.result?.artifacts)
                ? taskData.result.artifacts
                : (Array.isArray(taskData?.output?.artifacts) ? taskData.output.artifacts : []));

        const imagesOut = [];
        const downloadBinaryImage = async (downloadUrl, withAuth = true) => {
            const imgRes = await this.fetchUpstream(downloadUrl, {
                method: 'GET',
                ...(withAuth ? { headers: this.buildAscendHeaders() } : {}),
                signal
            });
            if (!imgRes.ok) return null;
            const buf = Buffer.from(await imgRes.arrayBuffer());
            if (!buf.length) return null;
            const mime = String(imgRes.headers?.get?.('content-type') || 'image/png').split(';')[0].trim();
            return { mimeType: mime.startsWith('image/') ? mime : 'image/png', data: buf.toString('base64') };
        };

        for (const artifact of artifacts) {
            if (!artifact) continue;
            if (typeof artifact === 'string') {
                const downloaded = await downloadBinaryImage(`${root}/tasks/${encodeURIComponent(platformId)}/artifacts/${encodeURIComponent(artifact)}/content`, true);
                if (downloaded) imagesOut.push(downloaded);
                continue;
            }
            if (typeof artifact === 'object') {
                const inline = extractInlineImages([artifact]);
                if (inline.length) {
                    imagesOut.push(...inline);
                    continue;
                }
                const aid = String(artifact.id || artifact.artifact_id || '').trim();
                if (aid) {
                    const downloaded = await downloadBinaryImage(`${root}/tasks/${encodeURIComponent(platformId)}/artifacts/${encodeURIComponent(aid)}/content`, true);
                    if (downloaded) {
                        imagesOut.push(downloaded);
                        continue;
                    }
                }
                const directUrl = String(artifact.url || artifact.content_url || '').trim();
                if (/^https?:\/\//i.test(directUrl)) {
                    const downloaded = await downloadBinaryImage(directUrl, isAscendHost(directUrl));
                    if (downloaded) imagesOut.push(downloaded);
                }
            }
        }

        if (!imagesOut.length) {
            const fallbackUrl = `${root}/videos/${encodeURIComponent(platformId)}/content`;
            const fallbackRes = await this.fetchUpstream(fallbackUrl, {
                method: 'GET',
                headers: this.buildAscendHeaders(),
                signal
            }).catch(() => null);
            if (fallbackRes && fallbackRes.ok) {
                const mime = String(fallbackRes.headers?.get?.('content-type') || '').split(';')[0].trim();
                if (mime.startsWith('image/')) {
                    const buf = Buffer.from(await fallbackRes.arrayBuffer());
                    if (buf.length) imagesOut.push({ mimeType: mime, data: buf.toString('base64') });
                }
            }
        }

        return {
            images: imagesOut,
            text: '',
            usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0 },
            finishReason: 'stop',
            endpoint: safeSubmitEndpoint,
            taskId: platformId
        };
    }

    // Video generation with Ascend 01 Platform (/v1/videos) async task protocol.
    // Returns { videos: [{ mimeType, buffer, sizeBytes }], text, usage, finishReason, endpoint, taskId }.
    async generateVideo({ prompt, seconds = 5, size = '720p-16:9', seed, negativePrompt = '', firstFrame = null, lastFrame = null, referenceImages = [], referenceAudios = [], signal, pollIntervalMs = 3000, timeoutMs = 300000 } = {}) {
        if (this.provider === 'gemini') {
            return this.generateGeminiVideo({ prompt, seconds, size, firstFrame, signal, timeoutMs });
        }
        if (!this.isAscendMediaHost) {
            const error = new Error(`视频模型目前支持 Gemini（gemini-omni 系列）和 01 平台（models.ascend.huawei.com）的 /v1/videos 异步任务协议；当前地址是 ${this.baseUrl}`);
            error.status = 400;
            throw error;
        }
        return this.generateAscendVideo({ prompt, seconds, size, seed, negativePrompt, firstFrame, lastFrame, referenceImages, referenceAudios, signal, pollIntervalMs, timeoutMs });
    }

    // Gemini 视频（gemini-omni-*-flash）：POST {base}/interactions 同步返回，视频以 base64 放在
    // steps[type=model_output].content[type=video].data。size 沿用 01 的 "720p-16:9" 写法。
    async generateGeminiVideo({ prompt, seconds = 5, size = '720p-16:9', firstFrame = null, signal } = {}) {
        const url = `${this.baseUrl}/interactions`;
        const safeEndpoint = sanitizeEndpointUrl(url, [this.apiKey]);
        const sizeText = String(size || '').toLowerCase();
        const resolution = (/(360p|720p|1080p|4k)/.exec(sizeText) || [])[1] || '720p';
        const aspectRatio = /9:16/.test(sizeText) ? '9:16' : '16:9';
        const duration = `${Math.min(Math.max(Math.round(Number(seconds) || 5), 3), 10)}s`;
        let input = String(prompt || '');
        if (firstFrame && firstFrame.data && /^image\//.test(String(firstFrame.mimeType || ''))) {
            input = [
                { type: 'image', mime_type: firstFrame.mimeType, data: firstFrame.data },
                { type: 'text', text: String(prompt || '') }
            ];
        }
        const res = await this.fetchUpstream(url, {
            method: 'POST',
            headers: this.applyExtraHeaders(this.buildAuthHeaders({ 'Content-Type': 'application/json' })),
            body: JSON.stringify(this.applyExtraBody({
                model: this.model,
                input,
                store: false,
                response_format: { type: 'video', duration, aspect_ratio: aspectRatio, resolution }
            })),
            signal
        });
        if (!res.ok) await parseErrorResponse(res, { endpoint: safeEndpoint });
        const data = await readProviderJson(res, { endpoint: safeEndpoint });
        const videos = [];
        const pushVideo = item => {
            if (!item || !item.data) return;
            const buffer = Buffer.from(String(item.data), 'base64');
            if (!buffer.length) return;
            const mime = String(item.mime_type || item.mimeType || 'video/mp4');
            videos.push({ mimeType: mime.startsWith('video/') ? mime : 'video/mp4', buffer, sizeBytes: buffer.length });
        };
        for (const step of Array.isArray(data?.steps) ? data.steps : []) {
            if (step?.type !== 'model_output') continue;
            for (const item of Array.isArray(step.content) ? step.content : []) {
                if (item?.type === 'video') pushVideo(item);
            }
        }
        if (!videos.length) pushVideo(data?.output_video);
        if (!videos.length) {
            const err = new Error(`Gemini 视频接口已响应（状态 ${data?.status || 'unknown'}），但没有返回视频`);
            err.status = 502;
            err.statusCode = 502;
            err.endpoint = safeEndpoint;
            err.rawBody = JSON.stringify({ status: data?.status, steps: (data?.steps || []).map(st => ({ type: st?.type, content: (st?.content || []).map(c => ({ type: c?.type, text: c?.text })) })) }).slice(0, 4000);
            throw err;
        }
        const usage = data?.usage || data?.usage_metadata || {};
        return {
            videos,
            text: '',
            usage: { promptTokens: usage.total_input_tokens || usage.input_tokens || 0, outputTokens: usage.total_output_tokens || usage.output_tokens || 0, totalTokens: usage.total_tokens || 0 },
            finishReason: 'stop',
            endpoint: safeEndpoint
        };
    }

    // 不花钱的连通性检查：GET {base}/models/{model}，能验证 Key 有效且账号能看到这个模型。
    async probeGeminiModel({ signal } = {}) {
        const url = `${this.baseUrl}/models/${encodeURIComponent(this.model)}`;
        const safeEndpoint = sanitizeEndpointUrl(url, [this.apiKey]);
        const res = await this.fetchUpstream(url, { method: 'GET', headers: this.applyExtraHeaders(this.buildAuthHeaders()), signal });
        if (!res.ok) await parseErrorResponse(res, { endpoint: safeEndpoint });
        const data = await readProviderJson(res, { endpoint: safeEndpoint });
        return {
            text: `Key 有效，模型可用：${data?.displayName || data?.name || this.model}（未实际生成视频）`,
            usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0 },
            finishReason: 'stop',
            endpoint: safeEndpoint
        };
    }

    async generateAscendVideo({ prompt, seconds = 5, size = '720p-16:9', seed, negativePrompt = '', firstFrame = null, lastFrame = null, referenceImages = [], referenceAudios = [], signal, pollIntervalMs = 3000, timeoutMs = 300000 } = {}) {
        const root = getAscendApiRoot(this.baseUrl);
        const submitUrl = `${root}/videos`;
        const safeSubmitEndpoint = sanitizeEndpointUrl(submitUrl, [this.apiKey]);
        const clampedSeconds = Math.min(Math.max(Math.round(Number(seconds) || 5), 1), 15);
        const resolvedSize = String(size || '').trim() || '720p-16:9';
        const toDataUrl = img => {
            if (!img) return '';
            if (typeof img === 'string' && /^data:image\//i.test(img)) return img;
            if (img && img.data && /^image\//.test(String(img.mimeType || ''))) return `data:${img.mimeType};base64,${img.data}`;
            return '';
        };
        const body = {
            model: this.model,
            prompt: String(prompt || ''),
            seconds: clampedSeconds,
            size: resolvedSize
        };
        if (Number.isFinite(Number(seed)) && Number(seed) !== 0) body.seed = Number(seed);
        if (negativePrompt) body.negative_prompt = String(negativePrompt);
        const firstUrl = toDataUrl(firstFrame);
        if (firstUrl) body.first_frame = firstUrl;
        const lastUrl = toDataUrl(lastFrame);
        if (lastUrl) body.last_frame = lastUrl;
        const refs = (Array.isArray(referenceImages) ? referenceImages : []).map(toDataUrl).filter(Boolean).slice(0, 6);
        if (refs.length) body.reference_images = refs;
        const audios = (Array.isArray(referenceAudios) ? referenceAudios : []).filter(v => typeof v === 'string' && v.trim()).slice(0, 3);
        if (audios.length) body.reference_audios = audios;

        const submitRes = await this.fetchUpstream(submitUrl, {
            method: 'POST',
            headers: this.buildAscendHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(this.applyExtraBody(body)),
            signal
        });
        if (!submitRes.ok) await parseErrorResponse(submitRes, { endpoint: safeSubmitEndpoint });
        const submitData = await readProviderJson(submitRes, { endpoint: safeSubmitEndpoint });
        const platformId = String(
            submitData?.platform_id || submitData?.id || submitData?.task_id
            || submitData?.data?.platform_id || submitData?.data?.id || ''
        ).trim();
        if (!platformId) {
            const err = new Error('01 平台 /v1/videos 未返回任务 ID（platform_id）');
            err.status = 502;
            err.statusCode = 502;
            err.endpoint = safeSubmitEndpoint;
            err.rawBody = JSON.stringify(submitData);
            throw err;
        }

        const taskUrl = `${root}/tasks/${encodeURIComponent(platformId)}`;
        const safeTaskEndpoint = sanitizeEndpointUrl(taskUrl, [this.apiKey]);
        const deadline = Date.now() + Math.max(5000, Number(timeoutMs) || 300000);
        const interval = Math.max(10, Number(pollIntervalMs) || 3000);
        let taskData = null;
        let lastStatus = 'queued';

        while (true) {
            if (signal?.aborted) {
                const abortErr = new Error('The operation was aborted.');
                abortErr.name = 'AbortError';
                throw abortErr;
            }
            const pollRes = await this.fetchUpstream(taskUrl, {
                method: 'GET',
                headers: this.buildAscendHeaders(),
                signal
            });
            if (!pollRes.ok) await parseErrorResponse(pollRes, { endpoint: safeTaskEndpoint });
            taskData = await readProviderJson(pollRes, { endpoint: safeTaskEndpoint });
            lastStatus = String(taskData?.status || taskData?.state || '').trim().toLowerCase();
            if (['completed', 'succeeded', 'success', 'done'].includes(lastStatus)) break;
            if (['failed', 'error', 'cancelled', 'canceled', 'timeout'].includes(lastStatus)) {
                const reason = String(taskData?.fail_reason || taskData?.error?.message || taskData?.error || taskData?.message || `任务状态 ${lastStatus}`).trim();
                const err = new Error(`01 平台视频生成任务失败：${reason}`);
                err.status = 502;
                err.statusCode = 502;
                err.endpoint = safeTaskEndpoint;
                err.rawBody = JSON.stringify(taskData);
                throw err;
            }
            if (Date.now() >= deadline) {
                const err = new Error(`01 平台视频生成任务轮询超时（任务 ${platformId}，当前状态 ${lastStatus || 'unknown'}）`);
                err.status = 504;
                err.statusCode = 504;
                err.endpoint = safeTaskEndpoint;
                err.rawBody = JSON.stringify(taskData);
                throw err;
            }
            await sleepWithSignal(interval, signal);
        }

        const downloadBinaryVideo = async (downloadUrl, withAuth = true) => {
            const vidRes = await this.fetchUpstream(downloadUrl, {
                method: 'GET',
                ...(withAuth ? { headers: this.buildAscendHeaders() } : {}),
                signal
            });
            if (!vidRes.ok) return null;
            const buf = Buffer.from(await vidRes.arrayBuffer());
            if (!buf.length) return null;
            const rawMime = String(vidRes.headers?.get?.('content-type') || 'video/mp4').split(';')[0].trim();
            const mimeType = rawMime.startsWith('video/') ? rawMime : 'video/mp4';
            return { mimeType, buffer: buf, sizeBytes: buf.length };
        };

        const videosOut = [];
        const primaryUrl = `${root}/videos/${encodeURIComponent(platformId)}/content`;
        const primary = await downloadBinaryVideo(primaryUrl, true).catch(() => null);
        if (primary) videosOut.push(primary);

        if (!videosOut.length) {
            const artifacts = Array.isArray(taskData?.artifacts)
                ? taskData.artifacts
                : (Array.isArray(taskData?.result?.artifacts)
                    ? taskData.result.artifacts
                    : (Array.isArray(taskData?.output?.artifacts) ? taskData.output.artifacts : []));
            for (const artifact of artifacts) {
                if (!artifact) continue;
                if (typeof artifact === 'string') {
                    const dl = await downloadBinaryVideo(`${root}/tasks/${encodeURIComponent(platformId)}/artifacts/${encodeURIComponent(artifact)}/content`, true);
                    if (dl) videosOut.push(dl);
                } else if (typeof artifact === 'object') {
                    const aid = String(artifact.id || artifact.artifact_id || '').trim();
                    if (aid) {
                        const dl = await downloadBinaryVideo(`${root}/tasks/${encodeURIComponent(platformId)}/artifacts/${encodeURIComponent(aid)}/content`, true);
                        if (dl) { videosOut.push(dl); continue; }
                    }
                    const directUrl = String(artifact.url || artifact.content_url || '').trim();
                    if (/^https?:\/\//i.test(directUrl)) {
                        const dl = await downloadBinaryVideo(directUrl, isAscendHost(directUrl));
                        if (dl) videosOut.push(dl);
                    }
                }
            }
        }

        if (!videosOut.length) {
            const err = new Error(`01 平台视频任务已完成（${platformId}），但未能下载到视频产物`);
            err.status = 502;
            err.statusCode = 502;
            err.endpoint = sanitizeEndpointUrl(primaryUrl, [this.apiKey]);
            throw err;
        }

        return {
            videos: videosOut,
            text: '',
            usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0 },
            finishReason: 'stop',
            endpoint: safeSubmitEndpoint,
            taskId: platformId
        };
    }

    async generateGemini({ messages, systemInstruction, maxOutputTokens, temperature, responseMimeType, json, thinkingBudget, signal, tools, toolChoice }) {
        const url = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`;
        const safeEndpoint = sanitizeEndpointUrl(url, [this.apiKey]);
        const body = {
            contents: toGeminiContents(messages, { model: this.model }),
            generationConfig: {
                maxOutputTokens: Math.round(Number(maxOutputTokens || this.settings.maxOutputTokens || 2048)),
                temperature: Number(temperature ?? this.settings.temperature ?? 0.7)
            }
        };
        if (Number.isFinite(Number(thinkingBudget)) && isGeminiThinkingCapable(this.model)) {
            body.generationConfig.thinkingConfig = { thinkingBudget: Math.max(0, Math.round(Number(thinkingBudget))) };
        }
        if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
        if (isJsonMode({ responseMimeType, json })) body.generationConfig.responseMimeType = 'application/json';
        const geminiTools = toGeminiTools(tools);
        if (geminiTools.length) body.tools = geminiTools;
        if (geminiTools.length && toolChoice === 'none') body.toolConfig = { functionCallingConfig: { mode: 'NONE' } };

        const res = await this.fetchUpstream(url, {
            method: 'POST',
            headers: this.applyExtraHeaders(this.buildAuthHeaders({ 'Content-Type': 'application/json' })),
            body: JSON.stringify(this.applyExtraBody(body)),
            signal
        });
        if (!res.ok) await parseErrorResponse(res, { toolsSent: geminiTools.length > 0, endpoint: safeEndpoint });
        const data = await readProviderJson(res, { endpoint: safeEndpoint });
        const usage = data.usageMetadata || {};
        const candidate = data.candidates && data.candidates[0];
        return {
            text: stripReasoningText(extractGeminiText(data)),
            toolCalls: extractGeminiToolCalls(data),
            usage: usageFromGemini(usage),
            finishReason: String(candidate && candidate.finishReason || ''),
            endpoint: safeEndpoint,
            raw: data
        };
    }

    async generateOpenAi({ messages, systemInstruction, maxOutputTokens, temperature, responseMimeType, json, signal, tools, toolChoice }) {
        const endpoint = `${this.baseUrl}/chat/completions`;
        const { body, openAiTools } = this.buildOpenAiBody({ messages, systemInstruction, maxOutputTokens, temperature, responseMimeType, json, tools, toolChoice, stream: false });

        const res = await this.fetchUpstream(endpoint, {
            method: 'POST',
            headers: this.applyExtraHeaders(this.buildAuthHeaders({
                'Content-Type': 'application/json'
            })),
            body: JSON.stringify(this.applyExtraBody(body)),
            signal
        });
        if (!res.ok) await parseErrorResponse(res, { toolsSent: openAiTools.length > 0, endpoint });
        const parsed = await parseOpenAiBufferedOrSse(res, { endpoint });
        if (parsed.kind === 'sse') {
            const settled = settleReasoningOnly(this.reasoningKey, { text: stripReasoningText(parsed.text), reasoning: parsed.reasoning, toolCalls: parsed.toolCalls, finishReason: parsed.finishReason });
            return {
                text: settled.text,
                reasoningOnly: settled.reasoningOnly,
                toolCalls: parsed.toolCalls,
                usage: usageFromOpenAi(parsed.usage),
                finishReason: parsed.finishReason,
                endpoint: sanitizeEndpointUrl(res.url || endpoint, [this.apiKey]),
                raw: null
            };
        }
        const data = parsed.data;
        const usage = data.usage || {};
        const choice = data.choices && data.choices[0];
        const msg = choice && choice.message;
        const rawContent = (msg && msg.content !== null && msg.content !== undefined && msg.content !== '')
            ? openAiDeltaText(msg)
            : (choice && choice.text) || '';
        const toolCalls = collectOpenAiToolCalls(msg && msg.tool_calls);
        const finishReason = String(choice && choice.finish_reason || '');
        const settled = settleReasoningOnly(this.reasoningKey, { text: stripReasoningText(rawContent), reasoning: openAiDeltaReasoning(msg), toolCalls, finishReason });
        return {
            text: settled.text,
            reasoningOnly: settled.reasoningOnly,
            toolCalls,
            usage: usageFromOpenAi(usage),
            finishReason,
            endpoint: sanitizeEndpointUrl(res.url || endpoint, [this.apiKey]),
            raw: data
        };
    }

    async generateOpenAiStream({ messages, systemInstruction, maxOutputTokens, temperature, onDelta, onReasoning, signal, tools, toolChoice }) {
        const endpoint = `${this.baseUrl}/chat/completions`;
        const { body, openAiTools } = this.buildOpenAiBody({ messages, systemInstruction, maxOutputTokens, temperature, tools, toolChoice, stream: true });
        const res = await this.fetchUpstream(endpoint, {
            method: 'POST',
            headers: this.applyExtraHeaders(this.buildAuthHeaders({
                'Content-Type': 'application/json',
                Accept: 'text/event-stream'
            })),
            body: JSON.stringify(this.applyExtraBody(body)),
            signal
        });
        if (!res.ok) await parseErrorResponse(res, { toolsSent: openAiTools.length > 0, endpoint });
        const reducer = createOpenAiSseReducer({ onDelta, onReasoning });
        await readSseResponse(res, payload => reducer.pushPayload(payload));
        const { text, reasoning, finishReason, usage, toolCalls, streamErrorPayload } = reducer.finish();
        if (streamErrorPayload && !text && !reasoning && !toolCalls.length) {
            const rawError = JSON.stringify(streamErrorPayload);
            const error = new Error(buildProviderErrorMessage(res, rawError, endpoint));
            attachHttpResponseMeta(error, { res, rawBody: rawError, endpoint });
            error.status = 502;
            error.statusCode = 502;
            throw error;
        }
        // 只有思考、没有正文不算「流式不可用」：不能回退去重发一遍请求，更不能把思考当正文
        if (!reasoning) assertStreamProducedText(text, toolCalls);
        const settled = settleReasoningOnly(this.reasoningKey, { text: stripReasoningText(text), reasoning, toolCalls, finishReason });
        if (!text && settled.text) onDelta(settled.text);
        return {
            text: settled.text,
            reasoningOnly: settled.reasoningOnly,
            toolCalls,
            usage: usageFromOpenAi(usage),
            finishReason,
            endpoint: sanitizeEndpointUrl(res.url || endpoint, [this.apiKey]),
            raw: null
        };
    }

    async generateGeminiStream({ messages, systemInstruction, maxOutputTokens, temperature, thinkingBudget, onDelta, onReasoning, signal, tools, toolChoice }) {
        const url = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:streamGenerateContent?alt=sse`;
        const safeEndpoint = sanitizeEndpointUrl(url, [this.apiKey]);
        const body = {
            contents: toGeminiContents(messages, { model: this.model }),
            generationConfig: {
                maxOutputTokens: Math.round(Number(maxOutputTokens || this.settings.maxOutputTokens || 2048)),
                temperature: Number(temperature ?? this.settings.temperature ?? 0.7)
            }
        };
        if (Number.isFinite(Number(thinkingBudget)) && isGeminiThinkingCapable(this.model)) {
            body.generationConfig.thinkingConfig = { thinkingBudget: Math.max(0, Math.round(Number(thinkingBudget))) };
        }
        // 界面要展示思考过程时请 Gemini 返回思考摘要（thought 部件），正文不受影响
        if (onReasoning && isGeminiThinkingCapable(this.model)) body.generationConfig.thinkingConfig = { ...(body.generationConfig.thinkingConfig || {}), includeThoughts: true };
        if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
        const geminiTools = toGeminiTools(tools);
        if (geminiTools.length) body.tools = geminiTools;
        if (geminiTools.length && toolChoice === 'none') body.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
        const res = await this.fetchUpstream(url, {
            method: 'POST',
            headers: this.applyExtraHeaders(this.buildAuthHeaders({ 'Content-Type': 'application/json', Accept: 'text/event-stream' })),
            body: JSON.stringify(this.applyExtraBody(body)),
            signal
        });
        if (!res.ok) await parseErrorResponse(res, { toolsSent: geminiTools.length > 0, endpoint: safeEndpoint });
        let text = '';
        let finishReason = '';
        let usage = {};
        const toolCalls = [];
        await readSseResponse(res, payload => {
            let data;
            try { data = JSON.parse(payload); } catch (_error) { return; }
            if (data.usageMetadata) usage = data.usageMetadata;
            const candidate = data.candidates && data.candidates[0];
            if (candidate && candidate.finishReason) finishReason = String(candidate.finishReason);
            // functionCall 部件整块到达，按出现顺序合成 id。
            toolCalls.push(...extractGeminiToolCalls(data, toolCalls.length));
            const thought = onReasoning ? extractGeminiThoughtText(data) : '';
            if (thought) onReasoning(thought);
            const delta = extractGeminiDeltaText(data);
            if (delta) {
                text += delta;
                onDelta(delta);
            }
        });
        assertStreamProducedText(text, toolCalls);
        return {
            text: stripReasoningText(text),
            toolCalls,
            usage: usageFromGemini(usage),
            finishReason,
            endpoint: safeEndpoint,
            raw: null
        };
    }

    async generateMiniMaxStream({ messages, systemInstruction, maxOutputTokens, temperature, onDelta, onReasoning, signal, tools, toolChoice }) {
        const endpoint = `${this.baseUrl}/chat/completions`;
        const configuredLimit = Math.round(Number(maxOutputTokens || this.settings.maxOutputTokens || 2048));
        const body = {
            model: this.model,
            messages: toOpenAiMessages(messages, systemInstruction, { model: this.model }),
            max_completion_tokens: Math.min(Math.max(configuredLimit, 8192), 32768),
            temperature: Number(temperature ?? this.settings.temperature ?? 0.7),
            reasoning_split: true,
            stream: true
        };
        const openAiTools = toOpenAiTools(tools);
        if (openAiTools.length) {
            body.tools = openAiTools;
            body.tool_choice = toolChoice === 'none' ? 'none' : 'auto';
        }
        const res = await this.fetchUpstream(endpoint, {
            method: 'POST',
            headers: this.applyExtraHeaders(this.buildAuthHeaders({
                'Content-Type': 'application/json',
                Accept: 'text/event-stream'
            })),
            body: JSON.stringify(this.applyExtraBody(body)),
            signal
        });
        if (!res.ok) await parseErrorResponse(res, { toolsSent: openAiTools.length > 0, endpoint });
        const reducer = createOpenAiSseReducer({ onDelta, onReasoning });
        await readSseResponse(res, payload => reducer.pushPayload(payload));
        const { text, reasoning, finishReason, usage, toolCalls, streamErrorPayload } = reducer.finish();
        if (streamErrorPayload && !text && !reasoning && !toolCalls.length) {
            const rawError = JSON.stringify(streamErrorPayload);
            const error = new Error(buildProviderErrorMessage(res, rawError, endpoint));
            attachHttpResponseMeta(error, { res, rawBody: rawError, endpoint });
            error.status = 502;
            error.statusCode = 502;
            throw error;
        }
        // 只有思考、没有正文不算「流式不可用」：不能回退去重发一遍请求，更不能把思考当正文
        if (!reasoning) assertStreamProducedText(text, toolCalls);
        const settled = settleReasoningOnly(this.reasoningKey, { text: stripReasoningText(text), reasoning, toolCalls, finishReason });
        if (!text && settled.text) onDelta(settled.text);
        return {
            text: settled.text,
            reasoningOnly: settled.reasoningOnly,
            toolCalls,
            usage: usageFromOpenAi(usage),
            finishReason,
            endpoint: sanitizeEndpointUrl(res.url || endpoint, [this.apiKey]),
            raw: null
        };
    }

    async generateMiniMax({ messages, systemInstruction, maxOutputTokens, temperature, onRetry, signal, tools, toolChoice }) {
        const bodyMessages = toOpenAiMessages(messages, systemInstruction, { model: this.model });
        const openAiTools = toOpenAiTools(tools);

        // M2.x 的思考内容会占 completion token。首轮给足空间；若仍被截断，
        // 自动把额度扩到 2 倍，并通过 reasoning_split 只向上层返回最终答案。
        const configuredLimit = Math.round(Number(maxOutputTokens || this.settings.maxOutputTokens || 2048));
        const firstLimit = Math.min(Math.max(configuredLimit, 8192), 16384);
        const limits = [firstLimit, Math.min(Math.max(firstLimit * 2, 16384), 32768)];
        // 重试会多次计费，promptTokens 累加；contextPromptTokens / cachedTokens 只取最后一次，代表上下文实际占用
        const aggregateUsage = { promptTokens: 0, outputTokens: 0, totalTokens: 0, reasoningTokens: 0, cachedTokens: 0, contextPromptTokens: 0 };
        let lastData = null;
        let lastFinishReason = '';

        for (let attempt = 0; attempt < limits.length; attempt += 1) {
            const body = {
                model: this.model,
                messages: bodyMessages,
                max_completion_tokens: limits[attempt],
                temperature: Number(temperature ?? this.settings.temperature ?? 0.7),
                reasoning_split: true
            };
            if (openAiTools.length) {
                body.tools = openAiTools;
                body.tool_choice = toolChoice === 'none' ? 'none' : 'auto';
            }
            const endpoint = `${this.baseUrl}/chat/completions`;
            const res = await this.fetchUpstream(endpoint, {
                method: 'POST',
                headers: this.applyExtraHeaders(this.buildAuthHeaders({
                    'Content-Type': 'application/json'
                })),
                body: JSON.stringify(this.applyExtraBody(body)),
                signal
            });
            if (!res.ok) await parseErrorResponse(res, { toolsSent: openAiTools.length > 0, endpoint });
            const data = await readProviderJson(res, { endpoint });
            const choice = data.choices && data.choices[0];
            const message = choice && choice.message;
            const toolCalls = collectOpenAiToolCalls(message && message.tool_calls);
            const usage = data.usage || {};
            const reasoningTokens = Number(usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens || 0);
            aggregateUsage.promptTokens += Number(usage.prompt_tokens || 0);
            aggregateUsage.outputTokens += Number(usage.completion_tokens || 0);
            aggregateUsage.contextPromptTokens = Number(usage.prompt_tokens || 0);
            aggregateUsage.cachedTokens = usageFromOpenAi(usage).cachedTokens;
            aggregateUsage.totalTokens += Number(usage.total_tokens || 0);
            aggregateUsage.reasoningTokens += reasoningTokens;
            lastData = data;
            lastFinishReason = String(choice && choice.finish_reason || '');
            const text = stripReasoningText(message && message.content);
            const truncated = lastFinishReason === 'length' || (!text && !toolCalls.length);

            if (!truncated) {
                return {
                    text,
                    toolCalls,
                    usage: aggregateUsage,
                    finishReason: lastFinishReason,
                    reasoningTokens: aggregateUsage.reasoningTokens,
                    endpoint: sanitizeEndpointUrl(res.url || endpoint, [this.apiKey]),
                    raw: data
                };
            }
            if (attempt < limits.length - 1 && typeof onRetry === 'function') {
                try {
                    onRetry({
                        reason: lastFinishReason === 'length' ? 'output_truncated' : 'empty_output',
                        previousLimit: limits[attempt],
                        nextLimit: limits[attempt + 1],
                        message: lastFinishReason === 'length'
                            ? `MiniMax 输出被截断，输出额度从 ${limits[attempt]} 调整为 ${limits[attempt + 1]} tokens 后重试`
                            : `MiniMax 未返回最终答案，输出额度调整为 ${limits[attempt + 1]} tokens 后重试`
                    });
                } catch (reportError) {
                    console.warn('[AI] MiniMax retry reporter failed:', reportError.message || reportError);
                }
            }
        }

        const error = new Error(`MiniMax 输出在 ${limits[1]} tokens 后仍被截断，已交由上层拆分任务重试`);
        error.code = 'AI_OUTPUT_TRUNCATED';
        error.finishReason = lastFinishReason;
        error.usage = aggregateUsage;
        error.raw = lastData;
        throw error;
    }

    async generateAnthropic({ messages, systemInstruction, maxOutputTokens, temperature, signal, tools, toolChoice }) {
        const body = {
            model: this.model,
            max_tokens: Math.round(Number(maxOutputTokens || this.settings.maxOutputTokens || 2048)),
            temperature: Number(temperature ?? this.settings.temperature ?? 0.7),
            messages: toAnthropicMessages(messages)
        };
        if (systemInstruction) body.system = systemInstruction;
        const anthropicTools = toAnthropicTools(tools);
        if (anthropicTools.length) {
            body.tools = anthropicTools;
            if (toolChoice === 'none') body.tool_choice = { type: 'none' };
        }

        const endpoint = `${this.baseUrl}/messages`;
        const res = await this.fetchUpstream(endpoint, {
            method: 'POST',
            headers: this.applyExtraHeaders(this.getAnthropicHeaders(false)),
            body: JSON.stringify(this.applyExtraBody(body)),
            signal
        });
        if (!res.ok) await parseErrorResponse(res, { toolsSent: anthropicTools.length > 0, endpoint });
        const data = await readProviderJson(res, { endpoint });
        const usage = data.usage || {};
        return {
            text: stripReasoningText(extractAnthropicText(data)),
            toolCalls: extractAnthropicToolCalls(data),
            usage: usageFromAnthropic(usage),
            finishReason: String(data.stop_reason || ''),
            endpoint: sanitizeEndpointUrl(res.url || endpoint, [this.apiKey]),
            raw: data
        };
    }

    async generateAnthropicStream({ messages, systemInstruction, maxOutputTokens, temperature, onDelta, onReasoning, signal, tools, toolChoice }) {
        const body = {
            model: this.model,
            max_tokens: Math.round(Number(maxOutputTokens || this.settings.maxOutputTokens || 2048)),
            temperature: Number(temperature ?? this.settings.temperature ?? 0.7),
            stream: true,
            messages: toAnthropicMessages(messages)
        };
        if (systemInstruction) body.system = systemInstruction;
        const anthropicTools = toAnthropicTools(tools);
        if (anthropicTools.length) {
            body.tools = anthropicTools;
            if (toolChoice === 'none') body.tool_choice = { type: 'none' };
        }
        const endpoint = `${this.baseUrl}/messages`;
        const res = await this.fetchUpstream(endpoint, {
            method: 'POST',
            headers: this.applyExtraHeaders(this.getAnthropicHeaders(true)),
            body: JSON.stringify(this.applyExtraBody(body)),
            signal
        });
        if (!res.ok) await parseErrorResponse(res, { toolsSent: anthropicTools.length > 0, endpoint });
        let text = '';
        let thought = false;
        let finishReason = '';
        let streamUsage = {};
        // tool_use 块：content_block_start 给 id/name，input_json_delta 拼 JSON，content_block_stop 收口。
        const openBlocks = new Map();
        const toolCalls = [];
        await readSseResponse(res, payload => {
            let data;
            try { data = JSON.parse(payload); } catch (_error) { return; }
            // message_start 带输入与缓存用量，message_delta 带累计输出（新版也可能带累计输入）
            if (data.type === 'message_start') streamUsage = { ...(data.message?.usage || {}) };
            if (data.type === 'message_delta') {
                streamUsage = { ...streamUsage, ...Object.fromEntries(Object.entries(data.usage || {}).filter(([, value]) => value !== null && value !== undefined)) };
                if (data.delta?.stop_reason) finishReason = String(data.delta.stop_reason);
            }
            if (data.type === 'content_block_start' && data.content_block?.type === 'tool_use') {
                openBlocks.set(data.index, { id: String(data.content_block.id || `toolu_${toolCalls.length}`), name: String(data.content_block.name || ''), json: '' });
            }
            if (data.type === 'content_block_delta' && data.delta?.type === 'input_json_delta' && openBlocks.has(data.index)) {
                openBlocks.get(data.index).json += String(data.delta.partial_json || '');
            }
            if (data.type === 'content_block_stop' && openBlocks.has(data.index)) {
                const block = openBlocks.get(data.index);
                openBlocks.delete(data.index);
                if (block.name) toolCalls.push({ id: block.id, name: block.name, args: parseToolArgs(block.json) });
            }
            // 思考块（thinking_delta）只进思考过程，不进正文
            if (data.type === 'content_block_delta' && data.delta?.type === 'thinking_delta' && data.delta.thinking) {
                thought = true;
                if (onReasoning) onReasoning(String(data.delta.thinking));
            }
            const delta = data.type === 'content_block_delta' && data.delta?.type === 'text_delta'
                ? String(data.delta.text || '')
                : '';
            if (delta) {
                text += delta;
                onDelta(delta);
            }
        });
        openBlocks.forEach(block => { if (block.name) toolCalls.push({ id: block.id, name: block.name, args: parseToolArgs(block.json) }); });
        if (!thought) assertStreamProducedText(text, toolCalls);
        return {
            text: stripReasoningText(text),
            reasoningOnly: thought && !text && !toolCalls.length,
            toolCalls,
            usage: usageFromAnthropic(streamUsage),
            finishReason,
            endpoint: sanitizeEndpointUrl(res.url || endpoint, [this.apiKey]),
            raw: null
        };
    }
}

function isAutoSwitchableError(error, emitted) {
    if (emitted || error?.name === 'AbortError' || error?.code === 'ABORT_ERR') return false;
    const status = Number(error && (error.status || error.statusCode));
    if ([400, 401, 403, 404, 408, 409, 422, 429].includes(status) || status >= 500) return true;
    return /timeout|timed out|fetch failed|network|socket|connection|ECONN|ENOTFOUND|EAI_AGAIN/i.test(String(error?.message || ''));
}

// 模型熔断（与基座 Web 版 src/agent/failover.js 同一规则）：某个模型配置连续 3 次可切换的失败后，60 秒内排到候选最后，
// 让对话直接走备用模型，不必每轮都先在坏掉的模型上等超时；所有候选都熔断时仍按原顺序尝试。
const MODEL_BREAKER_FAILS = 3;
const MODEL_BREAKER_OPEN_MS = 60 * 1000;
const modelBreakers = new Map();
const SWITCH_NOTICE_MS = 10 * 60 * 1000;
const switchNotices = new Map();
const breakerKey = settings => String(settings.profileId || `${normalizeProvider(settings.provider)}|${settings.baseUrl || ''}|${settings.model || ''}`);
const breakerOpen = key => (modelBreakers.get(key)?.openUntil || 0) > Date.now();
function recordModelFailure(key) {
    const state = modelBreakers.get(key) || { fails: 0, openUntil: 0 };
    state.fails += 1;
    if (state.fails >= MODEL_BREAKER_FAILS) Object.assign(state, { fails: 0, openUntil: Date.now() + MODEL_BREAKER_OPEN_MS });
    modelBreakers.set(key, state);
}
const recordModelSuccess = key => modelBreakers.delete(key);

// 切到备用模型时在告警台留一条（同一对「主 → 备」10 分钟内只记一次），让管理员知道主模型出了问题
function noticeSwitch(from, to, error) {
    const key = `${from.label}→${to.label}`;
    if (Date.now() - (switchNotices.get(key) || 0) < SWITCH_NOTICE_MS) return;
    switchNotices.set(key, Date.now());
    try {
        require('./alert-center-repository').addEvent({
            eventType: 'system',
            severity: 'warn',
            title: `模型已自动切换：${from.label} → ${to.label}`,
            message: `${from.label} 暂时不可用（${redactText(String(error?.message || error || ''), { secrets: [from.apiKey, to.apiKey] }).slice(0, 300)}），本轮已改用 ${to.label}。连续失败 ${MODEL_BREAKER_FAILS} 次的模型会在 ${MODEL_BREAKER_OPEN_MS / 1000} 秒内被跳过。`,
            actor: 'system',
            source: 'ai_auto_switch',
            objectType: 'ai_model',
            objectId: from.label,
            detail: { from: from.label, to: to.label, status: error?.status || error?.statusCode || null },
            aiStatus: 'not_applicable'
        }).catch(() => {});
    } catch (_) { /* 告警台不可用不影响对话 */ }
}

class AutoSwitchAiClient {
    constructor(settings = {}) {
        this.settings = settings;
        this.provider = normalizeProvider(settings.provider);
        this.model = settings.model;
        const configured = [settings, ...(Array.isArray(settings.fallbackProfiles) ? settings.fallbackProfiles : [])]
            .filter(item => item && item.hasApiKey && item.keyLooksValid)
            .map(item => ({ client: new AiProviderClient(item), key: breakerKey(item), label: `${normalizeProvider(item.provider)}/${item.model}`, apiKey: item.apiKey }));
        // 熔断中的放到最后（全部熔断时保持原顺序）
        const healthy = configured.filter(item => !breakerOpen(item.key));
        this.entries = healthy.length ? [...healthy, ...configured.filter(item => breakerOpen(item.key))] : configured;
        this.candidates = this.entries.map(item => item.client);
    }

    async generateText(options = {}) {
        let lastError;
        for (let index = 0; index < this.entries.length; index += 1) {
            const entry = this.entries[index];
            const client = entry.client;
            let emitted = false;
            const attemptOptions = typeof options.onDelta === 'function'
                ? { ...options, onDelta: delta => { emitted = true; options.onDelta(delta); } }
                : options;
            try {
                const result = await client.generateText(attemptOptions);
                recordModelSuccess(entry.key);
                if (index > 0) {
                    result.autoSwitch = {
                        used: true,
                        from: `${this.provider}/${this.model}`,
                        to: `${client.provider}/${client.model}`,
                        attempts: index + 1
                    };
                }
                return result;
            } catch (error) {
                lastError = error;
                const switchable = isAutoSwitchableError(error, emitted);
                if (switchable) recordModelFailure(entry.key);
                if (index >= this.entries.length - 1 || !switchable) throw error;
                console.warn(`[AI] ${client.provider}/${client.model} unavailable; auto-switching to the next configured model: ${redactText(error.message, { secrets: [client.apiKey] })}`);
                noticeSwitch(entry, this.entries[index + 1], error);
            }
        }
        throw lastError || new Error('没有可用的 AI 模型配置');
    }

    generateChat(options = {}) {
        return this.generateText(options);
    }
}

function createClient(settings = {}) {
    const fallbacks = Array.isArray(settings.fallbackProfiles) ? settings.fallbackProfiles : [];
    const hasBuiltinFallback = fallbacks.some(item => item && item.isBuiltinFallback);
    if (fallbacks.length && (settings.autoSwitchEnabled === true || hasBuiltinFallback)) {
        return new AutoSwitchAiClient(settings);
    }
    return new AiProviderClient(settings);
}

module.exports = {
    DEFAULT_BASE_URLS,
    configureUpstreamFetch,
    getBaseUrl,
    isAscendHost,
    isAscendAsyncMedia,
    getAscendApiRoot,
    sanitizeEndpointUrl,
    normalizeProvider,
    normalizeMessages,
    stripReasoningText,
    isAutoSwitchableError,
    createClient,
    resetModelBreakers: () => { modelBreakers.clear(); switchNotices.clear(); },
    // 平台自检用：每个模型配置的连续失败次数和是否在熔断中
    modelBreakerStatus: () => [...modelBreakers.entries()].map(([key, state]) => ({ key, fails: state.fails, open: state.openUntil > Date.now(), openUntil: state.openUntil ? new Date(state.openUntil).toISOString() : null }))
};
