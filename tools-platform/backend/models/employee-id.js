// 工号的规范形式：去掉可选的首字母，z00569258 与 00569258、dwx1545337 与 wx1545337 视为同一人；
// 其余账号（admin、团队账号名等）原样小写。与数字人基座版 share-service.js 的 userKey 一致。
function userKey(value) {
    const text = String(value || '').trim().toLowerCase();
    const match = /^[a-z]?(wx\d{4,}|\d{4,})$/.exec(text);
    return match ? match[1] : text;
}

const sameUser = (a, b) => userKey(a) === userKey(b);

module.exports = { userKey, sameUser };
