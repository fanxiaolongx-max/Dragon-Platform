// JSON 接口响应压缩：对话历史、内网共享同步等大响应在弱网下差别很大（文本通常压到 1/5～1/10）。
// 只接管 res.json：流式接口（NDJSON / SSE）用 res.write，不受影响；不引入额外依赖。
const zlib = require('zlib');

const THRESHOLD = 4096;

function jsonGzip({ threshold = THRESHOLD } = {}) {
    return (req, res, next) => {
        if (!/\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))) return next();
        const json = res.json.bind(res);
        res.json = body => {
            if (res.headersSent || req.method === 'HEAD') return json(body);
            let text;
            try { text = JSON.stringify(body); } catch { return json(body); }
            if (text === undefined || Buffer.byteLength(text) < threshold) return json(body);
            zlib.gzip(text, { level: 5 }, (error, buf) => {
                if (res.headersSent || res.writableEnded) return;
                if (error) return json(body);
                res.vary('Accept-Encoding');
                res.set('Content-Encoding', 'gzip');
                res.type('application/json; charset=utf-8');
                res.removeHeader('Content-Length');
                res.end(buf);
            });
            return res;
        };
        next();
    };
}

module.exports = jsonGzip;
