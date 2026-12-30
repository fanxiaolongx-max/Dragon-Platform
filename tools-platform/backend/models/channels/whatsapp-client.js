// WhatsApp Web 多设备客户端封装（基于 @whiskeysockets/baileys）：
// - 懒加载 Baileys（纯 JS，无浏览器依赖），内网禁用或未连接时不产生任何网络请求；
// - 封装 Markdown → WhatsApp 格式转换（*粗体*、_斜体_、~删除线~、代码块）与长文本安全切分；
// - 支持测试注入自定义 socket 工厂，单测不依赖外网。
const fs = require('fs');

const TEXT_LIMIT = 3800;
const VERSION_FETCH_TIMEOUT_MS = 8000;

let baileysPromise = null;
let socketFactoryOverride = null;

function createSilentLogger() {
    const noop = () => {};
    const logger = {
        level: 'silent',
        trace: noop,
        debug: noop,
        info: noop,
        warn: noop,
        error: noop,
        fatal: noop,
        child() { return logger; }
    };
    return logger;
}

async function loadBaileys() {
    const major = Number.parseInt(String(process.versions?.node || '0').split('.')[0], 10);
    if (major > 0 && major < 20) {
        throw Object.assign(
            new Error(`WhatsApp 多设备协议需要 Node.js 20+ 运行环境（当前 Node ${process.versions.node}）`),
            { code: 'WHATSAPP_NODE_TOO_OLD', statusCode: 400 }
        );
    }
    if (!baileysPromise) {
        baileysPromise = import('@whiskeysockets/baileys').catch(error => {
            baileysPromise = null;
            throw Object.assign(new Error(`加载 WhatsApp 协议库失败：${error.message}`), { code: 'WHATSAPP_SDK_LOAD_FAILED', statusCode: 500 });
        });
    }
    return baileysPromise;
}

/** Markdown → WhatsApp 原生格式：*粗体*、_斜体_、~删除线~、等宽块；表格放进代码块；相对链接只保留文字。 */
function toWhatsAppText(markdown) {
    const kept = [];
    const keep = block => `\u0000${kept.push(block) - 1}\u0000`;
    let text = String(markdown || '').replace(/\u0000/g, '');
    text = text.replace(/```[^\n`]*\n([\s\S]*?)(?:\n?```|$)/g, (_m, code) => keep(`\`\`\`\n${code.replace(/\n$/, '')}\n\`\`\``));
    text = text.replace(/`([^`\n]+)`/g, (_m, code) => keep(`\`${code}\``));
    text = text.replace(/(?:^\|.*\|[ \t]*(?:\n|$)){2,}/gm, table => {
        const rows = table.trim().split('\n')
            .filter(row => !/^\|[\s:|-]+\|\s*$/.test(row))
            .map(row => row.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim().replace(/\*\*/g, '')).join(' | '));
        return `${keep(`\`\`\`\n${rows.join('\n')}\n\`\`\``)}\n`;
    });
    text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1（$2）');
    text = text.replace(/\[([^\]]+)\]\((?:\/|#)[^)]*\)/g, '$1');
    text = text
        .replace(/^#{1,6}\s+(.+)$/gm, (_m, title) => `*${title.replace(/\*\*/g, '').trim()}*`)
        .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
        .replace(/~~([^~\n]+)~~/g, '~$1~')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    for (let i = 0; i < 4 && text.includes('\u0000'); i += 1) {
        text = text.replace(/\u0000(\d+)\u0000/g, (_m, index) => kept[Number(index)] ?? '');
    }
    return text;
}

/** 按换行切分长文本，代码块被切开时两端自动补齐 ``` 标记。 */
function chunkText(text, size = TEXT_LIMIT) {
    const chunks = [];
    let rest = String(text || '').trim();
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

async function resolveLatestVersion(baileys) {
    try {
        const result = await Promise.race([
            baileys.fetchLatestBaileysVersion(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), VERSION_FETCH_TIMEOUT_MS))
        ]);
        if (Array.isArray(result?.version) && result.version.length === 3) return result.version;
    } catch { /* 使用 Baileys 内置默认协议版本 */ }
    return undefined;
}

async function createSocket({ authDir, onConnectionUpdate, onMessagesUpsert, onCredsUpdate } = {}) {
    if (typeof socketFactoryOverride === 'function') {
        return socketFactoryOverride({ authDir, onConnectionUpdate, onMessagesUpsert, onCredsUpdate });
    }
    const baileys = await loadBaileys();
    fs.mkdirSync(authDir, { recursive: true });
    const logger = createSilentLogger();
    const { state, saveCreds } = await baileys.useMultiFileAuthState(authDir);
    const version = await resolveLatestVersion(baileys);
    const makeWASocket = baileys.makeWASocket || baileys.default;
    const keys = typeof baileys.makeCacheableSignalKeyStore === 'function'
        ? baileys.makeCacheableSignalKeyStore(state.keys, logger)
        : state.keys;
    const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: { creds: state.creds, keys },
        logger,
        browser: baileys.Browsers?.macOS ? baileys.Browsers.macOS('Dragon Claw') : ['Dragon Claw', 'Chrome', '1.0.0'],
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        connectTimeoutMs: 25000,
        defaultQueryTimeoutMs: 25000
    });
    sock.ev.on('creds.update', async () => {
        try { await saveCreds(); } catch { /* ignore */ }
        if (typeof onCredsUpdate === 'function') onCredsUpdate(state.creds);
    });
    if (typeof onConnectionUpdate === 'function') {
        sock.ev.on('connection.update', update => onConnectionUpdate(update, baileys.DisconnectReason || {}));
    }
    if (typeof onMessagesUpsert === 'function') {
        sock.ev.on('messages.upsert', payload => onMessagesUpsert(payload));
    }
    return {
        sock,
        creds: state.creds,
        DisconnectReason: baileys.DisconnectReason || {},
        close() {
            try { sock.ev?.removeAllListeners?.('connection.update'); } catch { /* ignore */ }
            try { sock.ev?.removeAllListeners?.('messages.upsert'); } catch { /* ignore */ }
            try { sock.ev?.removeAllListeners?.('creds.update'); } catch { /* ignore */ }
            try { sock.end?.(undefined); } catch { /* ignore */ }
            try { sock.ws?.close?.(); } catch { /* ignore */ }
        }
    };
}

function setSocketFactoryForTest(factory) {
    socketFactoryOverride = factory || null;
}

module.exports = {
    TEXT_LIMIT,
    toWhatsAppText,
    chunkText,
    loadBaileys,
    createSocket,
    setSocketFactoryForTest
};
