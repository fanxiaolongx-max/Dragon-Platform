// 对话里的本地文件：Agent / 微信 / WeLink / 我的对话 回复中引用的本机文件，在网页里预览图片、下载文件。
// 权限沿用 Dragon Claw 工作区门禁：本机或管理员可读本机任意普通文件（凭据文件、隐藏目录除外）；
// 远程普通账号只能读平台 outputs 目录（以及 TOOLS_AGENT_FILE_ROOTS 追加的目录）。
const express = require('express');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const access = require('../models/agent-workspace-access');
const guard = require('../models/agent-path-guard');
const artifacts = require('../models/agent-artifacts');
const { getTenantId } = require('../models/tenant-context');
const { syncAuthCookieIfMissing } = require('../middleware/auth');
const boundary = require('../models/team-boundary');
const sharedGrants = require('../models/shared-file-grants');
const lanFiles = require('../models/lan-share-files');

const router = express.Router();
const PLATFORM_ROOT = path.resolve(__dirname, '../..');
// 隐藏目录里只放行 Agent 明确的产出目录（生图、附件、页面截图/可视化），不开放整个 .codex。
const AGENT_MEDIA_DIRS = ['.codex/generated_images', '.codex/attachments', '.codex/visualizations'].map(dir => path.join(os.homedir(), dir));
const WORKBUDDY_MEDIA_ROOT = process.env.WORKBUDDY_CONFIG_DIR?.trim() || path.join(os.homedir(), '.workbuddy');
AGENT_MEDIA_DIRS.push(...['blobs', 'clipboard-images'].map(dir => path.join(WORKBUDDY_MEDIA_ROOT, dir)));
const ANTIGRAVITY_MEDIA_ROOT = process.env.ANTIGRAVITY_APP_DATA_DIR?.trim() || path.join(os.homedir(), '.gemini/antigravity');
AGENT_MEDIA_DIRS.push(path.join(ANTIGRAVITY_MEDIA_ROOT, 'brain'));

const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const AUDIO_TYPES = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac' };
const MEDIA_TYPES = { ...IMAGE_TYPES, ...AUDIO_TYPES, '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };
const TEXT_TYPES = new Set(['.txt', '.md', '.csv', '.tsv', '.json', '.jsonl', '.log', '.yaml', '.yml', '.xml', '.sql', '.css', '.scss', '.less', '.jsx', '.tsx', '.cjs', '.mjs', '.vue', '.svelte', '.toml', '.ini', '.cfg', '.conf', '.properties', '.plist', '.proto', '.graphql', '.c', '.h', '.cpp', '.hpp', '.cs', '.java', '.kt', '.kts', '.swift', '.rb', '.go', '.rs', '.r', '.lua', '.php', '.dart', '.bash', '.zsh', '.bat', '.cmd']);
const DOWNLOAD_TYPES = new Set(['.pdf', '.xlsx', '.xls', '.xlsm', '.csv', '.docx', '.doc', '.pptx', '.ppt', '.zip', '.7z', '.rar', '.gz', '.tgz', '.tar', '.html', '.htm', '.mp4', '.mov', '.webm', '.mp3', '.wav', '.m4a', '.ndjson', '.py', '.js', '.ts', '.sh', '.ps1']);

function allowedExtension(ext) {
    return Boolean(MEDIA_TYPES[ext]) || TEXT_TYPES.has(ext) || DOWNLOAD_TYPES.has(ext);
}

function extraRoots() {
    return [path.join(PLATFORM_ROOT, 'outputs'), ...String(process.env.TOOLS_AGENT_FILE_ROOTS || '').split(path.delimiter)]
        .map(item => item.trim()).filter(Boolean).map(item => path.resolve(item));
}

function fileError(status, code, message) {
    const error = new Error(message);
    error.statusCode = status;
    error.code = code;
    return error;
}

function normalizeInput(raw) {
    let value = String(raw || '').trim();
    if (!value || value.length > 4096 || value.includes('\0')) throw fileError(400, 'AGENT_FILE_INVALID', '无效的文件路径');
    if (/^file:\/\//i.test(value)) {
        try { value = decodeURIComponent(new URL(value).pathname); } catch (_error) { throw fileError(400, 'AGENT_FILE_INVALID', '无效的文件路径'); }
        if (/^\/[A-Za-z]:\//.test(value)) value = value.slice(1);
    }
    // 引用里常见的 a.md:55、a.md:55:3、a.md#L55
    value = value.replace(/#L\d+(?:-L?\d+)?$/i, '').replace(/(\.[A-Za-z0-9]{1,8}):\d+(?::\d+)?$/, '$1');
    if (value.startsWith('~/')) value = path.join(os.homedir(), value.slice(2)); // 团队账号随后按团队边界校验，家目录不会放行
    if (!path.isAbsolute(value)) throw fileError(400, 'AGENT_FILE_RELATIVE', '只支持本机绝对路径');
    return path.resolve(value);
}

/** 内网直连共享里、在别的电脑上的文件：返回 { remote: 登记行, cached, ext, name, size } */
async function resolveRemote(req, abs) {
    const entry = await sharedGrants.remoteEntry(`${getTenantId()}::${req.user?.username || ''}`, abs).catch(() => null);
    if (!entry) return null;
    const ext = path.extname(abs).toLowerCase();
    if (!allowedExtension(ext)) throw fileError(415, 'AGENT_FILE_TYPE', `不支持预览或下载 ${ext || '无扩展名'} 文件`);
    const cached = await lanFiles.cachedFile(entry.share_id, entry.path);
    return { remote: entry, cached, ext, name: path.basename(abs), size: cached ? cached.size : (entry.size === null ? null : Number(entry.size)) };
}

/** 解析并校验，返回 { real, stat, ext, name }；越权、敏感、不存在都抛错。 */
async function resolveFile(req, raw) {
    const abs = normalizeInput(raw);
    // 别的电脑上的共享文件优先：本机碰巧有同名路径也不能拿本机文件冒充
    const remote = await resolveRemote(req, abs);
    if (remote) return remote;
    let real;
    try { real = await fsp.realpath(abs); } catch (_error) { throw fileError(404, 'AGENT_FILE_NOT_FOUND', '文件不存在或已被移动'); }
    const ext = path.extname(real).toLowerCase();
    if (!allowedExtension(ext)) throw fileError(415, 'AGENT_FILE_TYPE', `不支持预览或下载 ${ext || '无扩展名'} 文件`);
    // 隐藏目录（.ssh、.git、.aws…）和凭据文件一律不出
    const agentMediaRoot = AGENT_MEDIA_DIRS.map(dir => {
        try { return fs.realpathSync(dir); } catch (_error) { return null; }
    }).find(dir => dir && guard.isInside(dir, real));
    // 只豁免可信产出目录自身的隐藏祖先；产出目录内仅放行 .user_uploaded 附件目录，其余隐藏子目录（如 .system_generated）仍禁止读取。
    const inspectedPath = agentMediaRoot ? path.relative(agentMediaRoot, real) : real;
    if (inspectedPath.split(/[\\/]/).some(part => part.startsWith('.') && part !== '.' && part !== '..' && !(agentMediaRoot && part === '.user_uploaded'))) throw fileError(403, 'AGENT_FILE_HIDDEN', '不能读取隐藏目录中的文件');
    try { guard.assertNotSecretFile(real); } catch (error) { throw fileError(403, error.code, error.message); }
    // Agent 的大结果文件和对话附件只给本人：管理员也不能读别人的
    const privateFile = artifacts.isUnderBase(real) || artifacts.isUnderUploads(real);
    const ownerKey = `${getTenantId()}::${req.user?.username || ''}`;
    const ownArtifact = privateFile && artifacts.ownsFile(ownerKey, real);
    // 共享对话里别人引用的文件：进行中共享的成员按登记只读（不复制，按需读取原文件）
    const granted = !ownArtifact && await sharedGrants.canRead(ownerKey, real).catch(() => false);
    if (privateFile && !ownArtifact && !granted) throw fileError(403, 'AGENT_FILE_FORBIDDEN', '只能查看自己的 Agent 结果文件和附件');
    // 团队账号：只能看本团队空间里的文件和自己的附件/结果文件
    if (granted) {
        // 已按共享登记放行
    } else if (boundary.isConfined(req.user)) {
        if (!ownArtifact && !boundary.isAllowedPath(getTenantId(), real)) throw fileError(403, 'AGENT_FILE_FORBIDDEN', '该文件不在你的团队空间内');
    } else if (!ownArtifact && !access.isAgentWorkspaceAllowed(req)) {
        const roots = extraRoots().map(root => { try { return fs.realpathSync(root); } catch (_error) { return null; } }).filter(Boolean);
        if (!roots.some(root => guard.isInside(root, real))) throw fileError(403, 'AGENT_FILE_FORBIDDEN', '该文件仅本机或管理员可查看');
    }
    const stat = await fsp.stat(real);
    if (!stat.isFile()) throw fileError(400, 'AGENT_FILE_NOT_FILE', '不是文件');
    return { real, stat, ext, name: path.basename(real), agentMedia: Boolean(agentMediaRoot) };
}

function sendError(res, error) {
    res.status(error.statusCode || 500).json({ code: error.code || 'AGENT_FILE_ERROR', error: error.statusCode ? error.message : '读取文件失败' });
}

function kindOf(ext) {
    return IMAGE_TYPES[ext] ? 'image' : AUDIO_TYPES[ext] ? 'audio' : 'file';
}
function previewableExt(ext) {
    return Boolean(MEDIA_TYPES[ext]) || TEXT_TYPES.has(ext) || ext === '.pdf';
}

// PPT / Word / Excel：本机装了 LibreOffice 时转成 PDF 预览（按文件修改时间缓存）
const OFFICE_PREVIEW_EXT = new Set(['.pptx', '.ppt', '.docx', '.doc', '.xlsx', '.xls', '.xlsm', '.odt', '.odp', '.ods', '.rtf']);
function officePreviewable(ext) {
    return OFFICE_PREVIEW_EXT.has(ext) && require('../models/office/render').status().canPdf;
}

// Windows 桌面端没有 LibreOffice 时可一键下载到用户目录（只有管理员账号能触发）
function canInstallRuntime(req) {
    const installer = require('../models/office/runtime-installer');
    return installer.supported() && !require('../models/office/render').status().canPdf && (req.user?.role === 'admin' || req.user?.isSuper === true);
}

router.get('/office-runtime', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...require('../models/office/runtime-installer').getState(), canInstall: canInstallRuntime(req), canPreview: require('../models/office/render').status().canPdf });
});

router.post('/office-runtime/install', async (req, res) => {
    try {
        if (!canInstallRuntime(req)) {
            const ready = require('../models/office/render').status().canPdf;
            return res.status(ready ? 200 : 403).json(ready ? { status: 'done', installed: true, canPreview: true } : { error: '当前账号或环境不能下载预览组件', code: 'OFFICE_RUNTIME_FORBIDDEN' });
        }
        res.json(await require('../models/office/runtime-installer').install());
    } catch (error) { sendError(res, error); }
});

async function buildStatPayload(req, rawPath) {
    const file = await resolveFile(req, rawPath);
    if (file.remote) {
        const progress = lanFiles.progressOf(file.remote.share_id, file.remote.path);
        return {
            name: file.name, size: file.size, kind: kindOf(file.ext), previewable: previewableExt(file.ext), officePreview: officePreviewable(file.ext),
            remote: true, cached: Boolean(file.cached), autoFetchBytes: lanFiles.AUTO_FETCH_BYTES,
            transferring: Boolean(progress), received: progress?.received || 0
        };
    }
    return {
        name: file.name, size: file.stat.size, mtimeMs: file.stat.mtimeMs,
        kind: IMAGE_TYPES[file.ext] ? 'image' : AUDIO_TYPES[file.ext] ? 'audio' : 'file',
        previewable: Boolean(MEDIA_TYPES[file.ext]) || TEXT_TYPES.has(file.ext) || file.ext === '.pdf',
        officePreview: officePreviewable(file.ext),
        officeInstall: OFFICE_PREVIEW_EXT.has(file.ext) && canInstallRuntime(req)
    };
}

router.get('/stat', async (req, res) => {
    try {
        syncAuthCookieIfMissing(req, res);
        const payload = await buildStatPayload(req, req.query.path);
        res.setHeader('Cache-Control', 'no-store');
        res.json(payload);
    } catch (error) { sendError(res, error); }
});

router.post('/stat-batch', async (req, res) => {
    syncAuthCookieIfMissing(req, res);
    const rawPaths = Array.isArray(req.body?.paths) ? req.body.paths : [];
    const unique = [...new Set(rawPaths.filter(item => typeof item === 'string' && item.trim()))].slice(0, 60);
    const items = {};
    await Promise.all(unique.map(async rawPath => {
        try {
            items[rawPath] = await buildStatPayload(req, rawPath);
        } catch (error) {
            items[rawPath] = { error: error?.message || '文件不可访问', code: error?.code || '' };
        }
    }));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items });
});

/** 别的电脑上的文件还没缓存：小文件（或用户点了「获取」）边从对方拉取边转给浏览器，同时写入本机缓存 */
async function streamRemote(req, res, file, type) {
    let started = false;
    const begin = total => {
        if (started || res.headersSent) return;
        started = true;
        res.setHeader('Content-Type', type);
        if (total) res.setHeader('Content-Length', String(total));
        res.setHeader('X-Lan-Transfer', '1');
        res.status(200);
        res.flushHeaders?.();
    };
    const cancel = new AbortController();
    res.on('close', () => { if (!res.writableFinished) cancel.abort(); });
    const cached = await lanFiles.fetchToCache(file.remote, {
        signal: cancel.signal,
        onHeaders: begin,
        onChunk: chunk => { if (!res.destroyed && !res.writableEnded) res.write(chunk); }
    });
    if (started) { if (!res.writableEnded) res.end(); return; }
    // 别人正在拉同一个文件：等它完成后直接读缓存
    if (!cached) throw fileError(502, 'AGENT_FILE_REMOTE_FAILED', '文件传输失败，请重试');
    res.sendFile(cached.path, { headers: { 'Content-Type': type }, dotfiles: 'allow' });
}

router.get(['/raw', '/view', '/download'], async (req, res) => {
    try {
        const file = await resolveFile(req, req.query.path);
        const isDownloadRoute = req.path.endsWith('/download');
        const download = isDownloadRoute || req.query.download === '1';
        const inline = !download && previewableExt(file.ext);
        const encoded = encodeURIComponent(file.name);
        const type = MEDIA_TYPES[file.ext] || (TEXT_TYPES.has(file.ext) ? 'text/plain; charset=utf-8' : file.ext === '.pdf' ? 'application/pdf' : 'application/octet-stream');
        if (file.remote && !file.cached) {
            // 大文件不自动拉：页面上显示「获取」与进度，用户点了才传（下载链接本身就是用户主动点的）
            const wanted = download || req.query.fetch === '1';
            if (!wanted && (file.size === null || file.size > lanFiles.AUTO_FETCH_BYTES)) {
                return res.status(409).json({ code: 'AGENT_FILE_REMOTE', error: '文件在共享者的电脑上，点击获取后传输', size: file.size, name: file.name });
            }
        }
        res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${encoded}"; filename*=UTF-8''${encoded}`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-cache');
        // 同源直接打开时不让文件里的脚本运行（SVG、HTML 等）；PDF 交给浏览器自带查看器
        if (file.ext !== '.pdf') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self' data:; style-src 'unsafe-inline'");
        res.setHeader('Content-Type', type);
        if (file.remote) {
            if (file.cached) return res.sendFile(file.cached.path, { headers: { 'Content-Type': type }, dotfiles: 'allow' });
            return await streamRemote(req, res, file, type);
        }
        res.sendFile(file.real, { headers: { 'Content-Type': type }, dotfiles: file.agentMedia ? 'allow' : 'deny' }, error => {
            if (error && !res.headersSent) sendError(res, fileError(500, 'AGENT_FILE_ERROR', '读取文件失败'));
        });
    } catch (error) {
        if (res.headersSent) { res.destroy(error); return; }
        sendError(res, error);
    }
});

// Office 文件的 PDF 预览：权限与 /raw 相同（resolveFile 校验），转换结果按路径 + 修改时间缓存
router.get('/office-pdf', async (req, res) => {
    try {
        const file = await resolveFile(req, req.query.path);
        if (!officePreviewable(file.ext)) throw fileError(415, 'AGENT_FILE_TYPE', OFFICE_PREVIEW_EXT.has(file.ext) ? '本机未安装 LibreOffice，暂不能在线预览，请下载查看' : '该文件不是 Office 文档');
        let source = file.real;
        let stat = file.stat;
        if (file.remote) {
            if (!file.cached) return res.status(409).json({ code: 'AGENT_FILE_REMOTE', error: '文件在共享者的电脑上，点击获取后再预览', size: file.size, name: file.name });
            source = file.cached.path;
            stat = await fsp.stat(source);
        }
        const pdf = await require('../models/office/render').cachedPdf(source, stat);
        const encoded = encodeURIComponent(`${path.basename(file.name, file.ext)}.pdf`);
        res.setHeader('Content-Disposition', `inline; filename="${encoded}"; filename*=UTF-8''${encoded}`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-cache');
        res.sendFile(pdf, { headers: { 'Content-Type': 'application/pdf' } }, error => {
            if (error && !res.headersSent) sendError(res, fileError(500, 'AGENT_FILE_ERROR', '读取预览失败'));
        });
    } catch (error) {
        if (res.headersSent) { res.destroy(error); return; }
        if (error.code === 'OFFICE_RENDER_FAILED' || error.code === 'OFFICE_RENDER_UNAVAILABLE') error.statusCode = 422;
        sendError(res, error);
    }
});

module.exports = router;
module.exports.resolveFile = resolveFile;
