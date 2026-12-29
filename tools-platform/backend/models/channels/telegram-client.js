// Telegram Bot API 客户端：只封装本频道用到的方法。令牌出现在请求地址里，所以任何错误信息都先抹掉令牌再抛出。
const API_BASE = () => String(process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
const TEXT_LIMIT = 4096;
const TOKEN_RE = /^\d{5,20}:[A-Za-z0-9_-]{20,100}$/;

class TelegramError extends Error {
    constructor(message, { code = 0, retryAfter = 0 } = {}) {
        super(message);
        this.name = 'TelegramError';
        this.errorCode = code;
        this.retryAfter = retryAfter;
    }
}

async function call(token, method, params = {}, { timeoutMs = 20000, signal } = {}) {
    const signals = [AbortSignal.timeout(timeoutMs), signal].filter(Boolean);
    let data;
    let status = 0;
    try {
        const res = await fetch(`${API_BASE()}/bot${token}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(params),
            signal: AbortSignal.any(signals)
        });
        status = res.status;
        data = await res.json();
    } catch (error) {
        const reason = error.name === 'TimeoutError' ? '请求超时' : (error.cause?.code || error.message || '网络错误');
        throw new TelegramError(`Telegram ${method}：${String(reason).split(token).join('****')}`, { code: status });
    }
    if (!data?.ok) {
        throw new TelegramError(`Telegram ${method}：${String(data?.description || `HTTP ${status}`).split(token).join('****')}`, {
            code: Number(data?.error_code) || status,
            retryAfter: Number(data?.parameters?.retry_after) || 0
        });
    }
    return data.result;
}

const escapeHtml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Markdown → Telegram 支持的少量 HTML。表格没有对应格式，放进等宽块。 */
function toTelegramHtml(markdown) {
    const kept = [];
    const keep = html => `\u0000${kept.push(html) - 1}\u0000`;
    let text = String(markdown || '').replace(/\u0000/g, '');
    text = text.replace(/```[^\n`]*\n([\s\S]*?)(?:\n?```|$)/g, (_m, code) => keep(`<pre>${escapeHtml(code)}</pre>`));
    text = text.replace(/`([^`\n]+)`/g, (_m, code) => keep(`<code>${escapeHtml(code)}</code>`));
    text = text.replace(/(?:^\|.*\|[ \t]*(?:\n|$)){2,}/gm, table => {
        const rows = table.trim().split('\n').filter(row => !/^\|[\s:|-]+\|\s*$/.test(row)).map(row => row.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim().replace(/\*\*/g, '')).join(' | '));
        return `${keep(`<pre>${escapeHtml(rows.join('\n'))}</pre>`)}\n`;
    });
    text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label, url) => keep(`<a href="${escapeHtml(url).replace(/"/g, '&quot;')}">${escapeHtml(label)}</a>`));
    text = text.replace(/\[([^\]]+)\]\((?:\/|#)[^)]*\)/g, '$1'); // 平台内的相对链接在 Telegram 里打不开，只留文字
    text = escapeHtml(text)
        .replace(/^#{1,6}\s+(.+)$/gm, (_m, title) => `<b>${title.replace(/\*\*/g, '')}</b>`)
        .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    // 保留块可能互相嵌套（链接文字里有行内代码），逐层还原
    for (let i = 0; i < 4 && text.includes('\u0000'); i += 1) text = text.replace(/\u0000(\d+)\u0000/g, (_m, index) => kept[Number(index)] ?? '');
    return text;
}

/** 按换行切分长文本；代码块被切开时在两段里分别补上起止标记。 */
function chunkMarkdown(markdown, size = 3200) {
    const chunks = [];
    let rest = String(markdown || '').trim();
    while (rest.length > size) {
        let cut = rest.lastIndexOf('\n', size);
        if (cut < size * 0.5) cut = size;
        let head = rest.slice(0, cut);
        rest = rest.slice(cut).replace(/^\n/, '');
        if ((head.match(/```/g) || []).length % 2) {
            head += '\n```';
            rest = `\`\`\`\n${rest}`;
        }
        chunks.push(head);
    }
    if (rest) chunks.push(rest);
    return chunks;
}

async function sendMarkdown(token, chatId, markdown, { replyTo = 0, threadId = 0 } = {}) {
    const chunks = chunkMarkdown(markdown);
    for (const [index, chunk] of (chunks.length ? chunks : ['（无回复内容）']).entries()) {
        const base = {
            chat_id: chatId,
            link_preview_options: { is_disabled: true },
            ...(threadId ? { message_thread_id: threadId } : {}),
            ...(replyTo && index === 0 ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {})
        };
        const html = toTelegramHtml(chunk);
        const attempt = async params => {
            try {
                return await call(token, 'sendMessage', params);
            } catch (error) {
                // 限流时按 Telegram 给的秒数等一次；等待过长就直接报错，不长时间占着
                if (error.errorCode !== 429 || !error.retryAfter || error.retryAfter > 30) throw error;
                await new Promise(resolve => setTimeout(resolve, error.retryAfter * 1000));
                return call(token, 'sendMessage', params);
            }
        };
        try {
            if (!html || html.length > TEXT_LIMIT * 2) throw new TelegramError('html unusable', { code: 400 });
            await attempt({ ...base, text: html, parse_mode: 'HTML' });
        } catch (error) {
            // 只有格式解析失败才退回纯文本；其他错误（被拉黑、群不存在）照实抛出，避免重复发送
            if (error.errorCode !== 400 || !/parse|entit|unusable|too long|empty/i.test(error.message)) throw error;
            await attempt({ ...base, text: chunk.slice(0, TEXT_LIMIT) });
        }
    }
    return Math.max(1, chunks.length);
}

module.exports = { TelegramError, TOKEN_RE, call, sendMarkdown, toTelegramHtml, chunkMarkdown };
