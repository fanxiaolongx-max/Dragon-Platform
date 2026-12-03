// Decode transport wrappers only. Never repair escapes, infer paths, or evaluate model text:
// a guessed JSON repair can silently change both Windows filenames and file contents.
function parseToolArgs(raw) {
    if (raw == null || (typeof raw === 'string' && !raw.trim())) return {};
    let value = raw;
    for (let depth = 0; depth < 6; depth++) {
        if (typeof value === 'string') {
            let text = value.trim();
            const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(text);
            if (fenced) text = fenced[1].trim();
            try { value = JSON.parse(text); } catch { break; }
            continue;
        }
        if (!value || typeof value !== 'object' || Array.isArray(value)) break;
        const keys = Object.keys(value);
        const wrapper = keys.find(key => key === '_raw' || key === '__raw');
        if (!wrapper) return value;
        // Mixed wrapped/direct fields are ambiguous: do not choose a write target silently.
        if (keys.length !== 1) break;
        value = value[wrapper];
    }
    return { __raw: typeof raw === 'string' ? raw : JSON.stringify(raw) };
}

function requireToolArgs(raw) {
    const args = parseToolArgs(raw);
    if (Object.hasOwn(args, '__raw')) {
        const error = new Error('工具参数不是有效的 JSON 对象。请重新调用工具，直接传入参数字段，不要使用 _raw / __raw 包装。例如 write_file 使用 {"path":"docs/result.html","content":"完整文件内容"}。Windows 和 macOS 均建议使用相对工作目录的路径及 / 分隔符；JSON 字符串内的反斜杠和换行必须正确转义。未执行本次操作。');
        error.code = 'AGENT_TOOL_ARGS_PARSE';
        throw error;
    }
    return args;
}

/**
 * 参数是不是“写到一半被截断”的 JSON：有的网关在输出上限截断时不报 finish_reason=length，
 * 只能看文本本身——以 { 开头、解析错误发生在末尾（字符串没闭合、缺逗号或右括号）。
 */
function looksTruncated(args) {
    let text = args && typeof args === 'object' && typeof args.__raw === 'string' ? args.__raw : (typeof args === 'string' ? args : '');
    for (let depth = 0; depth < 6 && text; depth++) {
        const trimmed = text.trim();
        if (!trimmed.startsWith('{')) return false;
        try {
            const value = JSON.parse(trimmed);
            if (value && typeof value === 'object' && typeof (value.__raw ?? value._raw) === 'string') { text = value.__raw ?? value._raw; continue; }
            return false;
        } catch (error) {
            const message = String(error.message || '');
            if (/Unterminated string|Unexpected end/i.test(message)) return true;
            const position = Number((message.match(/position (\d+)/) || [])[1]);
            return Number.isFinite(position) && position >= trimmed.length - 1;
        }
    }
    return false;
}

module.exports = { parseToolArgs, requireToolArgs, looksTruncated };
