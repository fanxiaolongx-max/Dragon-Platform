// 网络请求桥：后端进程发起 fetch，由主进程用 Electron 会话（系统代理 / PAC / 证书策略）执行，响应体分块流式送回。
// 主进程只做 IO 转发，不解析内容；SSE 等流式响应保持逐块到达。

const ABORT_EVENT = 'fetch.abort';

function abortError(signal) {
    if (signal && signal.reason !== undefined) return signal.reason;
    try { return new DOMException('This operation was aborted', 'AbortError'); }
    catch (_error) { const error = new Error('This operation was aborted'); error.name = 'AbortError'; return error; }
}

function headerPairs(headers) {
    try { return [...new Headers(headers || {})]; } catch (_error) { return []; }
}

// ── 主进程侧 ────────────────────────────────────────────
// fetchFor(url, init, options) 返回标准 Response；options 原样来自后端（例如 { verifySsl }）
function createFetchServer({ getRpc, fetchFor, log = () => {} }) {
    const active = new Map();

    async function pump(rid, response, rpc) {
        const body = response.body;
        if (!body) { rpc.stream({ sid: rid, kind: 'end' }); active.delete(rid); return; }
        const reader = body.getReader();
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (!rpc.stream({ sid: rid, kind: 'chunk', data: value })) { reader.cancel().catch(() => {}); break; }
            }
            rpc.stream({ sid: rid, kind: 'end' });
        } catch (error) {
            rpc.stream({ sid: rid, kind: 'error', error: { message: error.message || String(error), name: error.name, code: error.code } });
        } finally {
            active.delete(rid);
        }
    }

    async function start(rid, url, init = {}, options = {}) {
        const controller = new AbortController();
        active.set(rid, controller);
        const rpc = getRpc();
        try {
            const response = await fetchFor(url, { ...init, signal: controller.signal }, options || {});
            const meta = {
                status: response.status,
                statusText: response.statusText,
                headers: headerPairs(response.headers),
                url: response.url,
                redirected: response.redirected
            };
            // 先把应答发出去，再开始推数据块（应答在本轮微任务里发送，setImmediate 一定在其之后）
            setImmediate(() => pump(rid, response, rpc));
            return meta;
        } catch (error) {
            active.delete(rid);
            throw error;
        }
    }

    function abort(rid) {
        const controller = active.get(rid);
        if (controller) { active.delete(rid); try { controller.abort(); } catch (_error) {} }
    }

    function abortAll() { for (const rid of [...active.keys()]) abort(rid); }

    return {
        handlers: { 'fetch.start': start },
        onEvent(name, payload) { if (name === ABORT_EVENT && payload) abort(payload.rid); },
        abortAll,
        activeCount: () => active.size
    };
}

// ── 后端进程侧 ──────────────────────────────────────────
function createBridgedFetch({ rpc, prefix = String(process.pid) }) {
    let seq = 0;
    const streams = new Map();

    function onStream(message) {
        const entry = streams.get(message.sid);
        if (!entry) return;
        if (message.kind === 'chunk') {
            try { entry.controller.enqueue(message.data instanceof Uint8Array ? message.data : new Uint8Array(message.data)); } catch (_error) {}
        } else if (message.kind === 'end') {
            streams.delete(message.sid);
            try { entry.controller.close(); } catch (_error) {}
        } else if (message.kind === 'error') {
            streams.delete(message.sid);
            const error = new Error(message.error && message.error.message || 'fetch failed');
            if (message.error && message.error.name) error.name = message.error.name;
            if (message.error && message.error.code) error.code = message.error.code;
            try { entry.controller.error(error); } catch (_error) {}
        }
    }

    // 后端进程断开时：未结束的响应体全部报错
    function failAll(error) {
        for (const [sid, entry] of streams) {
            streams.delete(sid);
            try { entry.controller.error(error); } catch (_error) {}
        }
    }

    async function serializeBody(url, init) {
        const body = init.body;
        if (body === undefined || body === null) return { body: undefined, headers: headerPairs(init.headers) };
        if (typeof body === 'string') return { body, headers: headerPairs(init.headers) };
        if (body instanceof ArrayBuffer) return { body: new Uint8Array(body), headers: headerPairs(init.headers) };
        if (ArrayBuffer.isView(body)) return { body: new Uint8Array(body.buffer, body.byteOffset, body.byteLength), headers: headerPairs(init.headers) };
        // FormData / Blob / URLSearchParams / 流：交给 Request 序列化（自动补 Content-Type，含 multipart 边界）
        const request = new Request(String(url), { method: init.method || 'POST', headers: init.headers, body, duplex: 'half' });
        return { body: new Uint8Array(await request.arrayBuffer()), headers: [...request.headers] };
    }

    async function bridgedFetch(input, init = {}, options = {}) {
        let url = input;
        if (input && typeof input === 'object' && typeof input.url === 'string' && !(input instanceof URL)) {
            // Request 对象：拆成 url + init
            init = { method: input.method, headers: input.headers, body: input.body ? await input.arrayBuffer() : undefined, signal: input.signal, ...init };
            url = input.url;
        }
        url = String(url);
        const signal = init.signal;
        if (signal && signal.aborted) throw abortError(signal);
        const rid = `${prefix}-${++seq}`;
        const { body, headers } = await serializeBody(url, init);
        let streamController = null;
        const stream = new ReadableStream({
            start(controller) { streamController = controller; },
            cancel() { streams.delete(rid); rpc.emit(ABORT_EVENT, { rid }); }
        });
        streams.set(rid, { controller: streamController });
        const onAbort = () => {
            rpc.emit(ABORT_EVENT, { rid });
            const entry = streams.get(rid);
            streams.delete(rid);
            if (entry) { try { entry.controller.error(abortError(signal)); } catch (_error) {} }
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        const plainInit = { method: init.method || (body !== undefined ? 'POST' : 'GET'), headers, body, redirect: init.redirect, cache: init.cache, referrer: init.referrer };
        let meta;
        try {
            meta = await (signal
                ? Promise.race([
                    rpc.call('fetch.start', [rid, url, plainInit, options]),
                    new Promise((_resolve, reject) => {
                        if (signal.aborted) reject(abortError(signal));
                        signal.addEventListener('abort', () => reject(abortError(signal)), { once: true });
                    })
                ])
                : rpc.call('fetch.start', [rid, url, plainInit, options]));
        } catch (error) {
            streams.delete(rid);
            if (signal) signal.removeEventListener('abort', onAbort);
            // 与原生 fetch 一致：网络错误是 TypeError
            if (error && error.name !== 'AbortError' && !(error instanceof TypeError)) {
                const wrapped = new TypeError('fetch failed');
                wrapped.cause = error;
                throw wrapped;
            }
            throw error;
        }
        const nullBody = [101, 103, 204, 205, 304].includes(meta.status);
        if (nullBody) { streams.delete(rid); try { streamController.close(); } catch (_error) {} }
        const response = new Response(nullBody ? null : stream, {
            status: meta.status >= 200 && meta.status <= 599 ? meta.status : 502,
            statusText: meta.statusText || '',
            headers: meta.headers
        });
        try { Object.defineProperty(response, 'url', { value: meta.url || url }); } catch (_error) {}
        try { Object.defineProperty(response, 'redirected', { value: Boolean(meta.redirected) }); } catch (_error) {}
        return response;
    }

    return { fetch: bridgedFetch, onStream, failAll, openStreams: () => streams.size };
}

module.exports = { createFetchServer, createBridgedFetch, ABORT_EVENT };
