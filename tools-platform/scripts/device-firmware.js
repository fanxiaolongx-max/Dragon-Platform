#!/usr/bin/env node
'use strict';
// 发布硬件设备的在线更新固件（docs/device-voice.md）。与服务使用同一数据目录（TOOLS_DATA_DIR）。
//   node scripts/device-firmware.js publish <FoloToy-AI-Passport.bin> [更新说明]
//   node scripts/device-firmware.js add <FoloToy-AI-Passport.bin> <发布时间> [更新说明]   补记以前的一版，设备不会去装
//   node scripts/device-firmware.js show
const firmware = require('../backend/models/device-firmware');

const describe = info => `${info.version}（${(info.size / 1024 / 1024).toFixed(2)} MB，构建 ${info.build.slice(0, 8)}）`;

async function main() {
    const [command, file, ...rest] = process.argv.slice(2);
    if (command === 'publish' && file) {
        console.log(`已发布 ${describe(await firmware.publish(file, { notes: rest.join(' ') }))}。在设备上长按上键，选「在线更新」。`);
    } else if (command === 'add' && file && rest.length) {
        console.log(`已补记 ${describe(await firmware.addPast(file, { publishedAt: Date.parse(rest[0]), notes: rest.slice(1).join(' ') }))}`);
    } else if (command === 'show') {
        const info = await firmware.current();
        console.log(info ? `当前发布：${describe(info)}，${new Date(info.publishedAt).toLocaleString('zh-CN', { hour12: false })}` : '还没有发布过固件。');
        for (const item of await firmware.history()) console.log(`  ${item.version}  ${new Date(item.publishedAt).toLocaleString('zh-CN', { hour12: false })}  ${item.notes || ''}`);
    } else {
        console.error('用法：node scripts/device-firmware.js publish <FoloToy-AI-Passport.bin> [更新说明] | add <固件> <发布时间> [更新说明] | show');
        process.exit(2);
    }
}

main().then(() => process.exit(0)).catch(error => {
    console.error(error.message);
    process.exit(1);
});
