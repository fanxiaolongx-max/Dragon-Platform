// 素材库（胶片素材库）接入：按关键词找已有的企业页面，把选中的页面原样拼进新生成的 PPT。
// 素材页保留原来的企业模板设计；拼接沿用 pptx-package 的单页合并，再按幻灯片描述里的位置重排。
const fs = require('fs');
const JSZip = require('jszip');

function repo() {
    return require('../slide-design-repository');
}

/** 关键词检索素材页：返回 [{ id, title, pageType, scenario, tags, summary, source, thumbnail }] */
async function search({ query = '', pageType = '', limit = 12 } = {}) {
    const items = await repo().listAssets({ query: String(query || '').trim(), pageType: String(pageType || '').trim(), limit: Math.min(30, Math.max(1, Number(limit) || 12)) });
    const out = [];
    for (const item of items) {
        let thumbnail = '';
        try {
            const thumb = await repo().getAssetThumbnail(item.id);
            if (thumb && fs.existsSync(thumb.absolutePath)) thumbnail = thumb.absolutePath;
        } catch (_error) { /* 没有缩略图 */ }
        out.push({
            id: item.id,
            title: String(item.extractedText || '').split('\n').map(line => line.trim()).find(Boolean)?.slice(0, 40) || item.fileName,
            pageType: item.pageType,
            scenario: item.usageScenario,
            tags: item.tags,
            summary: String(item.summary || item.extractedText || '').replace(/\s+/g, ' ').slice(0, 120),
            source: `${item.sourceFilename} 第 ${item.pageNumber} 页`,
            thumbnail
        });
    }
    return out;
}

async function assetBuffer(id) {
    const result = await repo().getAssetFile(String(id || ''));
    if (!result || !fs.existsSync(result.absolutePath)) throw Object.assign(new Error(`素材库里没有这一页：${id}`), { code: 'OFFICE_LIBRARY_MISSING' });
    return fs.readFileSync(result.absolutePath);
}

/**
 * 把素材页插入生成好的 PPT。library: [{ position（在整份 PPT 中的序号，从 0 开始）, assetId }]
 */
async function insertSlides(deckBuffer, library) {
    if (!library.length) return deckBuffer;
    const { combineSingleSlidePptx } = require('../pptx-package');
    const buffers = [deckBuffer];
    for (const item of library) buffers.push(await assetBuffer(item.assetId));
    const merged = await combineSingleSlidePptx(buffers);
    const zip = await JSZip.loadAsync(merged);
    const presentationName = 'ppt/presentation.xml';
    const xml = await zip.file(presentationName).async('string');
    const list = xml.match(/<p:sldIdLst>([\s\S]*?)<\/p:sldIdLst>/);
    if (!list) return merged;
    const ids = list[1].match(/<p:sldId\b[^>]*\/>/g) || [];
    const generated = ids.slice(0, ids.length - library.length);
    const appended = ids.slice(ids.length - library.length);
    const total = ids.length;
    const libraryAt = new Map(library.map((item, index) => [item.position, appended[index]]));
    const ordered = [];
    let next = 0;
    for (let position = 0; position < total; position += 1) {
        if (libraryAt.has(position)) ordered.push(libraryAt.get(position));
        else if (next < generated.length) ordered.push(generated[next++]);
    }
    // 位置超出范围的素材页补在最后
    for (const item of appended) if (!ordered.includes(item)) ordered.push(item);
    while (next < generated.length) ordered.push(generated[next++]);
    zip.file(presentationName, xml.replace(list[0], `<p:sldIdLst>${ordered.join('')}</p:sldIdLst>`));
    const app = zip.file('docProps/app.xml');
    if (app) zip.file('docProps/app.xml', (await app.async('string')).replace(/<Slides>\d+<\/Slides>/i, `<Slides>${total}</Slides>`));
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

module.exports = { search, insertSlides, assetBuffer };
