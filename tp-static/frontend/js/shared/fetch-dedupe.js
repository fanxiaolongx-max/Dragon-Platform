/**
 * shared/fetch-dedupe.js - 合并同一时刻重复发出的 GET /api 请求，并支持首屏预取
 *
 * 首页各模块启动时会各自请求同一个接口（nav-settings、tenants、desktop-agents/settings…），
 * 这里只合并“仍在进行中”的相同请求：请求结束即释放，不缓存已完成的业务数据。
 * 每个调用方拿到的都是独立的 Response 副本，可以各自读取 body。
 *
 * 首屏预取：页面一开始用 POST /api/home/bootstrap 一次取回多个首屏接口（远程访问只回源一次），
 * 之后模块发出的同一个 GET 直接使用预取结果。每条结果只用一次、15 秒后作废，之后的刷新照常走网络。
 */
(function () {
    'use strict';
    if (window.__toolsFetchDedupe || typeof window.fetch !== 'function') return;
    window.__toolsFetchDedupe = true;

    const nativeFetch = window.fetch.bind(window);
    const pending = new Map();
    const prefetched = new Map();
    const recentOk = new Map();
    const PREFETCH_TTL_MS = 15000;
    const PREFETCH_REUSE_MS = 3500;
    const SHORT_CACHE_MS = 2500;
    // 流式或有副作用风险的路径不合并
    const SKIP = /\/(stream|events|sse|download|export)(\/|\?|$)/i;
    // 启动/切换时会被多个独立模块在几百毫秒内重复拉取的只读元数据接口
    const SHORT_CACHE_PATHS = new Set([
        '/api/channels/available',
        '/api/ai/conversation-list',
        '/api/channels/welink/threads',
        '/api/shared-conversations/inbox',
        '/api/shared-conversations/mine',
        '/api/lan-share/status',
        '/api/lan-share/me',
        '/api/desktop-agents/settings',
        '/api/ai/connector-status',
        '/api/app-version',
        '/api/migration-status',
        '/api/uiv/scripts',
        '/api/sla/config',
        '/api/sla/groups'
    ]);
    const IDENTITY_HEADERS = new Set(['authorization', 'x-tenant-id', 'x-tools-tenant-id', 'accept-language']);
    const READONLY_POST_PATHS = new Set(['/api/home/bootstrap', '/api/agent-files/stat-batch', '/api/desktop-pet/language']);

    function apiGetUrl(input, init) {
        if (typeof input !== 'string' && !(input instanceof URL)) return null;
        if (init && init.body != null) return null;
        if (String(init?.method || 'GET').toUpperCase() !== 'GET') return null;
        let url;
        try { url = new URL(String(input), window.location.href); } catch { return null; }
        if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/') || SKIP.test(url.pathname)) return null;
        return url;
    }

    function dedupeKey(url, init) {
        // 仅按 URL 与鉴权/租户/语言头区分，避免不同模块传不传 credentials 或 Content-Type 导致无法合并
        const headers = [...new Headers(init?.headers || {}).entries()]
            .filter(([k]) => IDENTITY_HEADERS.has(k.toLowerCase()))
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k.toLowerCase()}:${v}`)
            .join('\n');
        return `${url.href}\n${headers}`;
    }

    function toResponse(hit) {
        const nullBody = hit.status === 204 || hit.status === 205 || hit.status === 304;
        return new Response(nullBody ? null : hit.body, { status: hit.status, headers: hit.headers || {} });
    }

    function raceWithSignal(promise, signal) {
        if (!signal) return promise;
        if (signal.aborted) return Promise.reject(signal.reason || new DOMException('Aborted', 'AbortError'));
        return new Promise((resolve, reject) => {
            const onAbort = () => reject(signal.reason || new DOMException('Aborted', 'AbortError'));
            signal.addEventListener('abort', onAbort, { once: true });
            promise.then(
                val => { signal.removeEventListener('abort', onAbort); resolve(val); },
                err => { signal.removeEventListener('abort', onAbort); reject(err); }
            );
        });
    }

    // 取出一条预取结果：首次命中后短暂保留 3.5 秒供同屏其他模块复用，避免同一接口再打一次网络
    function takePrefetched(url, input, init) {
        const entry = prefetched.get(url.href);
        if (!entry) return null;
        if (!entry.touched) {
            entry.touched = true;
            setTimeout(() => {
                if (prefetched.get(url.href) === entry) prefetched.delete(url.href);
            }, PREFETCH_REUSE_MS);
        }
        return entry.promise.then(hit => (hit && hit.status >= 200 && hit.status < 500 ? toResponse(hit) : nativeFetch(input, init)));
    }

    function prefetch(paths, headers = {}) {
        const list = [...new Set((paths || []).filter(path => typeof path === 'string'))];
        if (!list.length) return;
        const batch = nativeFetch('/api/home/bootstrap', {
            method: 'POST',
            cache: 'no-store',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ paths: list })
        }).then(res => (res.ok ? res.json() : null)).catch(() => null);
        list.forEach(path => {
            const href = new URL(path, window.location.href).href;
            const entry = { promise: batch.then(data => data?.results?.[path] || null), touched: false };
            prefetched.set(href, entry);
        });
        batch.finally(() => setTimeout(() => list.forEach(path => prefetched.delete(new URL(path, window.location.href).href)), PREFETCH_TTL_MS));
    }

    window.fetch = function (input, init) {
        const url = apiGetUrl(input, init);
        if (!url) {
            // 任何写操作发生时立即清空短时只读缓存，避免读到旧数据
            const method = String(init?.method || 'GET').toUpperCase();
            if (method !== 'GET' && typeof input === 'string') {
                try {
                    const mutUrl = new URL(input, window.location.href);
                    if (mutUrl.origin === window.location.origin && mutUrl.pathname.startsWith('/api/') && !READONLY_POST_PATHS.has(mutUrl.pathname)) {
                        recentOk.clear();
                    }
                } catch {}
            }
            return nativeFetch(input, init);
        }
        const key = dedupeKey(url, init);
        const signal = init?.signal;
        if (SHORT_CACHE_PATHS.has(url.pathname)) {
            const cached = recentOk.get(key);
            if (cached && Date.now() - cached.at < SHORT_CACHE_MS) {
                return raceWithSignal(Promise.resolve(cached.response.clone()), signal);
            }
            if (cached) recentOk.delete(key);
        }
        let shared = pending.get(key);
        if (!shared) {
            const sharedInit = signal ? { ...init, signal: undefined } : init;
            shared = takePrefetched(url, input, sharedInit) || nativeFetch(input, sharedInit);
            pending.set(key, shared);
            const release = () => { if (pending.get(key) === shared) pending.delete(key); };
            shared.then(response => {
                if (response && response.ok && SHORT_CACHE_PATHS.has(url.pathname)) {
                    recentOk.set(key, { at: Date.now(), response: response.clone() });
                }
                release();
            }, release);
        }
        return raceWithSignal(shared.then(response => response.clone()), signal);
    };

    window.ToolsFetchPrefetch = prefetch;
})();
