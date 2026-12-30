#!/usr/bin/env node
'use strict';
// 发布网页版卡片（docs/device-voice.md）。与服务使用同一数据目录（TOOLS_DATA_DIR）。
//   python3 web-sim/build.py <目录>            # 在固件仓库里
//   node scripts/device-sim.js publish <目录>
//   node scripts/device-sim.js show
const sim = require('../backend/models/device-sim');

async function main() {
    const [command, dir] = process.argv.slice(2);
    if (command !== 'show' && !(command === 'publish' && dir)) {
        console.error('用法：node scripts/device-sim.js publish <目录> | show');
        process.exit(2);
    }
    const info = command === 'publish' ? await sim.publish(dir) : await sim.current();
    console.log(info ? `网页版卡片 ${info.version}，${Object.keys(info.apps).length} 个应用，${new Date(info.publishedAt).toLocaleString('zh-CN', { hour12: false })} 发布。` : '还没有发布过网页版卡片。');
}

main().then(() => process.exit(0)).catch(error => {
    console.error(error.message);
    process.exit(1);
});
