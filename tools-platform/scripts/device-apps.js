#!/usr/bin/env node
'use strict';
// 发布硬件设备的小应用（docs/device-voice.md）。与服务使用同一数据目录（TOOLS_DATA_DIR）。
//   python3 tools/build_apps.py <目录>          # 在固件仓库里
//   node scripts/device-apps.js publish <目录>
//   node scripts/device-apps.js show
const apps = require('../backend/models/device-apps');

async function main() {
    const [command, dir] = process.argv.slice(2);
    if (command === 'publish' && dir) {
        const info = await apps.publish(dir);
        console.log(`已发布 ${info.apps.length} 个应用（ABI ${info.abi}）。卡片会在联网空闲时更新目录。`);
    } else if (command === 'show') {
        const info = await apps.current(1);
        console.log(info ? `${new Date(info.publishedAt).toLocaleString('zh-CN', { hour12: false })} 发布，${info.apps.length} 个：${info.apps.map(app => app.name).join('、')}` : '还没有发布过应用。');
    } else {
        console.error('用法：node scripts/device-apps.js publish <目录> | show');
        process.exit(2);
    }
}

main().then(() => process.exit(0)).catch(error => {
    console.error(error.message);
    process.exit(1);
});
