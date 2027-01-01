// 跟着账号走的界面偏好：外观、宽屏、完成时通知。换浏览器、换地址、重新登录后都能恢复。
// 值的写法与浏览器本地保存的一致（frontend/js/shared/platform-core.js 的 ToolsAccountPrefs）。
// 全平台一份，由 routes/auth.js 固定在超级管理员空间里读写，不随当前团队变化。
const { readKV, writeKV, deleteKV } = require('./kv-store');

const CATEGORY = 'account_preferences';
const ALLOWED = { theme: ['light', 'dark', 'system'], wide: ['0', '1'], notify: ['on', 'off'] };

function clean(values) {
    const result = {};
    for (const [key, allowed] of Object.entries(ALLOWED)) if (allowed.includes(values?.[key])) result[key] = values[key];
    return result;
}

const read = async username => clean(await readKV(CATEGORY, username, {}));

// 逐个写入，避免同时改两项时后写的盖掉先写的
let queue = Promise.resolve();
function save(username, patch) {
    const job = queue.then(async () => {
        const next = { ...await read(username), ...clean(patch) };
        await writeKV(CATEGORY, username, next);
        return next;
    });
    queue = job.catch(() => {});
    return job;
}

module.exports = { clean, read, save, remove: username => deleteKV(CATEGORY, username) };
