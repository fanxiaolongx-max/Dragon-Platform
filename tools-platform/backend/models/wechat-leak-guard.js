// 防止微信数据被推到公开仓库或静态站点：识别微信号 / 群 ID 这类只会出现在真实数据里的标识。
// 静态发布（snapshot-publish-service）和推送前检查（scripts/check-wechat-leak.js）共用。
const PLACEHOLDER = /^(\d)\1*0*\d?@|^10{6,}\d*@/; // 测试用的假群 ID：111…@、10000000001@

function findWechatIds(contents) {
    const text = Buffer.isBuffer(contents) ? contents.toString('latin1') : String(contents ?? '');
    const found = text.match(/\bwxid_[a-z0-9]{10,}\b|\b\d{8,}@chatroom\b/g) || [];
    return [...new Set(found)].filter(id => !PLACEHOLDER.test(id));
}

// 返回含有真实微信标识的文件名；只给文件名，不给内容，避免写进日志
function leakedFiles(output) {
    return [['index.html', output.html], ...(output.files || [])]
        .filter(([, contents]) => findWechatIds(contents).length)
        .map(([name]) => name);
}

module.exports = { findWechatIds, leakedFiles };
