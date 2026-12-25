// 在网页里判断某个位置的鼠标光标（小手、输入光标、拖动…）和悬停提示文字。
// 返回 { cursor, title }；位置落在跨站内嵌框架里时返回 { frame:true, x, y }，由调用方进框架里再问一次。
// wantNode=true 时返回那个框架元素本身。
const SCRIPT = (x, y, wantNode) => {
    let doc = document, el = doc.elementFromPoint(x, y);
    for (let i = 0; el && i < 12; i++) {
        const shadow = el.shadowRoot?.elementFromPoint(x, y);
        if (shadow && shadow !== el) { el = shadow; continue; }
        if (!/^I?FRAME$/.test(el.tagName)) break;
        const box = el.getBoundingClientRect(), style = getComputedStyle(el);
        x -= box.left + el.clientLeft + (parseFloat(style.paddingLeft) || 0);
        y -= box.top + el.clientTop + (parseFloat(style.paddingTop) || 0);
        let inner = null; try { inner = el.contentDocument; } catch (_error) { /* 跨站 */ }
        if (!inner) return wantNode ? el : { frame: true, x, y };
        doc = inner; el = doc.elementFromPoint(x, y);
    }
    if (!el || wantNode) return wantNode ? null : { cursor: 'default', title: '' };
    const style = doc.defaultView.getComputedStyle(el);
    let cursor = style.cursor.split(',').pop().trim();
    if (cursor === 'auto') {
        cursor = 'default';
        if (el.isContentEditable) cursor = 'text';
        else if (style.userSelect !== 'none') {
            const node = doc.caretRangeFromPoint?.(x, y)?.startContainer;
            if (node?.nodeType === 3) {
                const range = doc.createRange(); range.selectNodeContents(node);
                if ([...range.getClientRects()].some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) cursor = 'text';
            }
        }
    }
    // 网页隐藏光标时通常自己画一个，但远程画面有延迟，保留真实光标更好用。
    if (cursor === 'none' || !/^[a-z-]{1,20}$/.test(cursor)) cursor = 'default';
    return { cursor, title: String(el.closest('[title]')?.getAttribute('title') || '').slice(0, 200) };
};
const expression = (x, y, wantNode = false) => `(${SCRIPT})(${Number(x)},${Number(y)},${wantNode})`;

/** ask(method, params, frameId?) 发 CDP 命令；frameId 指跨站框架。 */
async function cursorAt(ask, x, y) {
    let frameId;
    for (let depth = 0; depth < 3; depth++) {
        const value = (await ask('Runtime.evaluate', { expression: expression(x, y), returnByValue: true }, frameId)).result?.value;
        if (!value?.frame) return value || { cursor: 'default', title: '' };
        try {
            const { result } = await ask('Runtime.evaluate', { expression: expression(x, y, true) }, frameId);
            const { node } = await ask('DOM.describeNode', { objectId: result.objectId }, frameId);
            ask('Runtime.releaseObject', { objectId: result.objectId }, frameId).catch(() => {});
            if (!node.frameId) break;
            frameId = node.frameId; x = value.x; y = value.y;
        } catch (_error) { break; }
    }
    return { cursor: 'default', title: '' };
}
module.exports = { cursorAt };
