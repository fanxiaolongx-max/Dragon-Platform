// 主进程 ↔ 后端进程（utilityProcess）之间的小型 RPC：请求/应答、单向事件、流式数据块。
// 两端都用它；传输层只需要 post(message) 和把收到的消息交给 receive(message)。
// 消息走 Electron 的结构化克隆：Buffer 到对面会变成 Uint8Array，函数不能传。

function toError(info) {
    const error = new Error(info && info.message || 'RPC 调用失败');
    if (info && info.code) error.code = info.code;
    if (info && info.statusCode) error.statusCode = info.statusCode;
    if (info && info.name && info.name !== 'Error') error.name = info.name;
    return error;
}

function errorInfo(error) {
    return {
        message: String(error && (error.message || error) || 'error'),
        code: error && error.code,
        statusCode: error && (error.statusCode || error.status),
        name: error && error.name
    };
}

function createRpc({ post, handlers = {}, onEvent = () => {}, onStream = null, log = () => {} }) {
    let seq = 0;
    const pending = new Map();
    let closedError = null;

    function send(message) {
        if (closedError) throw closedError;
        post(message);
    }

    function call(method, args = [], { timeoutMs = 0 } = {}) {
        if (closedError) return Promise.reject(closedError);
        const id = ++seq;
        return new Promise((resolve, reject) => {
            let timer = null;
            if (timeoutMs > 0) {
                timer = setTimeout(() => {
                    pending.delete(id);
                    const error = new Error(`RPC ${method} 超时（${timeoutMs}ms）`);
                    error.code = 'RPC_TIMEOUT';
                    reject(error);
                }, timeoutMs);
                timer.unref?.();
            }
            pending.set(id, { resolve, reject, timer, method });
            try { send({ t: 'call', id, method, args }); }
            catch (error) { pending.delete(id); if (timer) clearTimeout(timer); reject(error); }
        });
    }

    function emit(name, payload) {
        try { send({ t: 'event', name, payload }); } catch (_error) { /* 对端已断开 */ }
    }

    function stream(message) {
        try { send({ t: 'stream', ...message }); return true; } catch (_error) { return false; }
    }

    async function handleCall(message) {
        const handler = handlers[message.method];
        if (typeof handler !== 'function') {
            try { send({ t: 'reply', id: message.id, ok: false, error: { message: `未知的 RPC 方法：${message.method}`, code: 'RPC_UNKNOWN_METHOD' } }); } catch (_error) {}
            return;
        }
        let reply;
        try {
            reply = { t: 'reply', id: message.id, ok: true, value: await handler(...(Array.isArray(message.args) ? message.args : [])) };
        } catch (error) {
            reply = { t: 'reply', id: message.id, ok: false, error: errorInfo(error) };
        }
        try { send(reply); }
        catch (error) {
            // 返回值无法克隆（例如带函数）时，至少让对方拿到错误而不是一直等
            if (!closedError) {
                log(`[RPC] ${message.method} 的返回值无法发送：${error.message || error}`);
                try { send({ t: 'reply', id: message.id, ok: false, error: errorInfo(error) }); } catch (_e) {}
            }
        }
    }

    function receive(message) {
        if (!message || typeof message !== 'object') return;
        if (message.t === 'call') { handleCall(message); return; }
        if (message.t === 'reply') {
            const entry = pending.get(message.id);
            if (!entry) return;
            pending.delete(message.id);
            if (entry.timer) clearTimeout(entry.timer);
            if (message.ok) entry.resolve(message.value);
            else entry.reject(toError(message.error));
            return;
        }
        if (message.t === 'event') { try { onEvent(message.name, message.payload); } catch (error) { log(`[RPC] 事件 ${message.name} 处理失败：${error.message || error}`); } return; }
        if (message.t === 'stream' && onStream) { try { onStream(message); } catch (error) { log(`[RPC] 数据流处理失败：${error.message || error}`); } }
    }

    // 对端退出：所有等待中的调用立刻失败，而不是挂到超时
    function close(reason = '后端进程已断开') {
        if (closedError) return;
        closedError = new Error(reason);
        closedError.code = 'RPC_CLOSED';
        for (const [id, entry] of pending) {
            pending.delete(id);
            if (entry.timer) clearTimeout(entry.timer);
            entry.reject(closedError);
        }
    }

    return { call, emit, stream, receive, close, get closed() { return Boolean(closedError); }, pendingCount: () => pending.size };
}

module.exports = { createRpc, errorInfo, toError };
