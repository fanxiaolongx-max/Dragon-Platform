// 对话里的图片 / 视频生成能力（与 agent-vision 同构）：
// - 按全局设置「丹青 · 绘图模型」与「光影 · 视频模型」按需挂载 generate_image / generate_video；
// - 生成结果保存到 agent-artifacts/<租户>/<账号>/generated-media/（严格按本人隔离，/api/agent-files 仅本人可读）；
// - 返回完整本机路径，前端 ChatFiles 自动把图片路径渲染为可放大预览图、把视频路径渲染为内嵌播放器与下载按钮。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const repo = require('./ai-settings-repository');
const aiProviderClient = require('./ai-provider-client');
const artifacts = require('./agent-artifacts');
const agentVision = require('./agent-vision');

const GENERATE_IMAGE_DEFINITION = {
    name: 'generate_image',
    description: '调用全局设置中已激活的「丹青 · 绘图模型」生成或修改图片，并保存成文件。生成成功后务必在最终回复中把返回的完整文件路径原样写出来，前端会自动渲染图片预览和下载按钮。',
    parameters: {
        type: 'object',
        properties: {
            prompt: { type: 'string', description: '详细的画面描述（主体、风格、构图、光线、色彩等）' },
            aspect_ratio: { type: 'string', enum: ['1:1', '16:9', '9:16', '4:3', '3:4'], description: '画幅比例，默认 1:1' },
            size: { type: 'string', description: '可选像素尺寸，如 1024x1024、1344x768（不填时按 aspect_ratio 自动映射）' },
            n: { type: 'integer', description: '生成张数（1–4），默认 1' },
            negative_prompt: { type: 'string', description: '不希望在画面中出现的元素（可选）' },
            seed: { type: 'integer', description: '随机种子（可选）' },
            reference_image_paths: {
                type: 'array',
                items: { type: 'string' },
                description: '可选参考图或底图的完整路径（最多 6 张，仅限用户上传附件、本轮截图或工作目录内图片）'
            }
        },
        required: ['prompt']
    }
};

const GENERATE_VIDEO_DEFINITION = {
    name: 'generate_video',
    description: '调用全局设置中已激活的「光影 · 视频模型」生成短视频（.mp4）并保存成文件。视频渲染通常需要 30–120 秒；生成成功后务必在最终回复中把返回的完整文件路径原样写出来，前端会自动渲染视频播放器与下载按钮。',
    parameters: {
        type: 'object',
        properties: {
            prompt: { type: 'string', description: '详细的视频脚本与镜头描述（主体动作、运镜、光影、氛围等）' },
            seconds: { type: 'integer', description: '视频时长（1–15 秒），默认 5 秒' },
            size: { type: 'string', description: '视频分辨率与比例，如 720p-16:9、720p-9:16、720p-1:1，默认 720p-16:9' },
            negative_prompt: { type: 'string', description: '不希望出现的内容（可选）' },
            seed: { type: 'integer', description: '随机种子（可选）' },
            first_frame_path: { type: 'string', description: '可选首帧图片的完整路径' },
            last_frame_path: { type: 'string', description: '可选尾帧图片的完整路径' },
            reference_image_paths: {
                type: 'array',
                items: { type: 'string' },
                description: '可选参考图完整路径数组（最多 6 张）'
            }
        },
        required: ['prompt']
    }
};

function isReadySettings(settings) {
    if (!settings || !settings.model) return false;
    return settings.authMode === 'none' || Boolean(settings.hasApiKey && settings.keyLooksValid);
}

function formatSize(bytes) {
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function timestampSlug() {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function extFromImageMime(mimeType = '') {
    const lower = String(mimeType || '').toLowerCase();
    if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
    if (lower.includes('webp')) return 'webp';
    if (lower.includes('gif')) return 'gif';
    return 'png';
}

function extFromVideoMime(mimeType = '') {
    const lower = String(mimeType || '').toLowerCase();
    if (lower.includes('webm')) return 'webm';
    if (lower.includes('quicktime') || lower.includes('mov')) return 'mov';
    return 'mp4';
}

function ensureMediaDir(owner) {
    const dir = path.join(artifacts.ownerDir(owner || 'default::local'), 'generated-media');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
}

function loadRefImages(paths, resolveImage) {
    if (!Array.isArray(paths) || !paths.length) return [];
    const out = [];
    for (const raw of paths.slice(0, 6)) {
        const text = String(raw || '').trim();
        if (!text) continue;
        const resolved = typeof resolveImage === 'function' ? resolveImage(text) : text;
        const loaded = agentVision.loadImage(resolved);
        out.push({ mimeType: loaded.mimeType, data: loaded.data });
    }
    return out;
}

function loadSingleRef(raw, resolveImage) {
    const text = String(raw || '').trim();
    if (!text) return null;
    const resolved = typeof resolveImage === 'function' ? resolveImage(text) : text;
    const loaded = agentVision.loadImage(resolved);
    return { mimeType: loaded.mimeType, data: loaded.data };
}

/**
 * 为本轮对话构造图片/视频生成能力上下文。
 * 未配置可用绘图与视频模型时返回 null（不向模型暴露无用工具）。
 */
async function forTurn({ signal } = {}) {
    const [imageSettings, videoSettings] = await Promise.all([
        repo.getImageRuntimeSettings().catch(() => null),
        repo.getVideoRuntimeSettings().catch(() => null)
    ]);
    const canImage = isReadySettings(imageSettings);
    const canVideo = isReadySettings(videoSettings);
    if (!canImage && !canVideo) return null;

    const capabilities = [];
    if (canImage) capabilities.push(`生图工具 generate_image（模型：${imageSettings.model}）`);
    if (canVideo) capabilities.push(`生视频工具 generate_video（模型：${videoSettings.model}）`);
    const prompt = `\n\n**已配置的媒体生成能力**：${capabilities.join('、')}。当用户要求画图、生成/修改图片或生成视频时，直接调用对应工具；生成成功后务必把工具返回的完整文件路径原样写在最终回复里，不要删改路径，界面会自动内嵌预览图片或视频播放器。`;

    return {
        canImage,
        canVideo,
        imageModel: canImage ? imageSettings.model : '',
        videoModel: canVideo ? videoSettings.model : '',
        prompt,
        async generateImage(args = {}, { owner = '', resolveImage, signal: callSignal, write } = {}) {
            if (!canImage) {
                return { content: '当前尚未配置可用的「丹青 · 绘图模型」：请在「全局设置 › AI 助手」配置绘图模型或一键接入 01 平台。', summary: '未配置绘图模型', isError: true };
            }
            const promptText = String(args.prompt || '').trim();
            if (!promptText) {
                return { content: '错误：生成图片的提示词（prompt）不能为空。', summary: '缺少提示词', isError: true };
            }
            const refImages = loadRefImages(args.reference_image_paths, resolveImage);
            const count = Math.min(Math.max(Math.round(Number(args.n) || 1), 1), 4);
            write?.({ type: 'status', status: `正在使用绘图模型 ${imageSettings.model} 生成图片…` });
            const client = aiProviderClient.createClient(imageSettings);
            const result = await client.generateImage({
                prompt: promptText,
                images: refImages,
                aspectRatio: String(args.aspect_ratio || '').trim(),
                size: String(args.size || '').trim(),
                n: count,
                negativePrompt: String(args.negative_prompt || '').trim(),
                seed: args.seed,
                signal: callSignal || signal
            });
            const generated = Array.isArray(result?.images) ? result.images : [];
            if (!generated.length) {
                return { content: `绘图模型 ${imageSettings.model} 未返回图片数据，请调整描述后重试。`, summary: '未返回图片', isError: true };
            }
            const dir = ensureMediaDir(owner);
            const stamp = `${timestampSlug()}-${crypto.randomBytes(3).toString('hex')}`;
            const saved = [];
            for (let i = 0; i < generated.length; i += 1) {
                const img = generated[i];
                const buf = Buffer.from(String(img.data || ''), 'base64');
                if (!buf.length) continue;
                const ext = extFromImageMime(img.mimeType);
                const suffix = generated.length > 1 ? `-${i + 1}` : '';
                const file = path.join(dir, `${stamp}-image${suffix}.${ext}`);
                fs.writeFileSync(file, buf, { mode: 0o600 });
                saved.push({ file, size: buf.length });
            }
            if (!saved.length) {
                return { content: '绘图模型返回的图片内容为空。', summary: '图片为空', isError: true };
            }
            const lines = saved.map((item, idx) => `${saved.length > 1 ? `${idx + 1}. ` : ''}${item.file}（${formatSize(item.size)}）`);
            return {
                content: `已使用绘图模型 ${imageSettings.model} 生成 ${saved.length} 张图片：\n${lines.join('\n')}\n\n请在回复中直接写出上述完整文件路径，用户即可立即预览与下载图片。`,
                summary: `已生成 ${saved.length} 张图片（${imageSettings.model}）`,
                artifactPath: saved[0].file,
                imagePaths: saved.map(item => item.file),
                previewPaths: saved.map(item => item.file)
            };
        },
        async generateVideo(args = {}, { owner = '', resolveImage, signal: callSignal, write } = {}) {
            if (!canVideo) {
                return { content: '当前尚未配置可用的「光影 · 视频模型」：请在「全局设置 › AI 助手」配置视频模型（Gemini gemini-omni-1.1-flash，或内网一键接入 01 平台）。', summary: '未配置视频模型', isError: true };
            }
            const promptText = String(args.prompt || '').trim();
            if (!promptText) {
                return { content: '错误：生成视频的提示词（prompt）不能为空。', summary: '缺少提示词', isError: true };
            }
            const seconds = Math.min(Math.max(Math.round(Number(args.seconds) || 5), 1), 15);
            const size = String(args.size || '').trim() || '720p-16:9';
            const firstFrame = loadSingleRef(args.first_frame_path, resolveImage);
            const lastFrame = loadSingleRef(args.last_frame_path, resolveImage);
            const referenceImages = loadRefImages(args.reference_image_paths, resolveImage);
            write?.({ type: 'status', status: `正在使用视频模型 ${videoSettings.model} 生成 ${seconds} 秒视频（可能需要 30–120 秒）…` });
            const client = aiProviderClient.createClient(videoSettings);
            const result = await client.generateVideo({
                prompt: promptText,
                seconds,
                size,
                negativePrompt: String(args.negative_prompt || '').trim(),
                seed: args.seed,
                firstFrame,
                lastFrame,
                referenceImages,
                signal: callSignal || signal
            });
            const generated = Array.isArray(result?.videos) ? result.videos : [];
            if (!generated.length) {
                return { content: `视频模型 ${videoSettings.model} 未返回视频文件，请稍后重试。`, summary: '未返回视频', isError: true };
            }
            const dir = ensureMediaDir(owner);
            const stamp = `${timestampSlug()}-${crypto.randomBytes(3).toString('hex')}`;
            const saved = [];
            for (let i = 0; i < generated.length; i += 1) {
                const vid = generated[i];
                const buf = Buffer.isBuffer(vid.buffer) ? vid.buffer : Buffer.from(String(vid.data || ''), 'base64');
                if (!buf.length) continue;
                const ext = extFromVideoMime(vid.mimeType);
                const suffix = generated.length > 1 ? `-${i + 1}` : '';
                const file = path.join(dir, `${stamp}-video${suffix}.${ext}`);
                fs.writeFileSync(file, buf, { mode: 0o600 });
                saved.push({ file, size: buf.length });
            }
            if (!saved.length) {
                return { content: '视频模型返回的视频内容为空。', summary: '视频为空', isError: true };
            }
            const lines = saved.map((item, idx) => `${saved.length > 1 ? `${idx + 1}. ` : ''}${item.file}（${formatSize(item.size)}）`);
            return {
                content: `已使用视频模型 ${videoSettings.model} 生成 ${seconds} 秒视频（${size}）：\n${lines.join('\n')}\n\n视频已直接显示在对话里（工具行下方可播放和下载），回复里简要说明即可，不必再贴文件路径。`,
                summary: `已生成 ${seconds}s 视频（${videoSettings.model}）`,
                artifactPath: saved[0].file,
                previewPaths: saved.map(item => item.file)
            };
        }
    };
}

module.exports = {
    GENERATE_IMAGE_DEFINITION,
    GENERATE_VIDEO_DEFINITION,
    forTurn
};
