#!/usr/bin/env node
'use strict';
// 在运行 Dragon Claw 的机器上管理设备钥匙（docs/device-voice.md）。
// 与服务使用同一数据目录：按服务的启动方式设置 TOOLS_DATA_DIR（桌面版为用户数据目录下的 data）。
//   node scripts/device-key.js create <账号> [设备名称]
//   node scripts/device-key.js list <账号>
//   node scripts/device-key.js revoke <账号> <钥匙 ID>
const keys = require('../backend/models/device-keys-repository');

function usage() {
    console.error('用法：node scripts/device-key.js create <账号> [设备名称] | list <账号> | revoke <账号> <钥匙 ID>');
    process.exit(2);
}

async function main() {
    const [command, username, extra] = process.argv.slice(2);
    if (!command || !username) usage();
    if (command === 'create') {
        const { key, device } = await keys.createKey({ username, name: extra });
        console.log(`已为 ${username} 创建设备钥匙「${device.name}」（ID ${device.id}）。`);
        console.log('钥匙只显示这一次，请立即写入设备，不要提交到代码仓库或发到聊天里：');
        console.log(key);
    } else if (command === 'list') {
        const devices = await keys.listKeys(username);
        if (!devices.length) console.log('没有设备钥匙。');
        for (const item of devices) {
            const used = item.lastUsedAt ? new Date(item.lastUsedAt).toLocaleString('zh-CN', { hour12: false }) : '从未使用';
            console.log(`${item.id}  ${item.name}  ${item.hint}  ${item.revoked ? '已作废' : '有效'}  最近使用：${used}`);
        }
    } else if (command === 'revoke') {
        if (!extra) usage();
        console.log(await keys.revokeKey({ id: extra, username }) ? '已作废。' : '没有找到这把有效的钥匙。');
    } else {
        usage();
    }
}

main().then(() => process.exit(0)).catch(error => {
    console.error(error.message);
    process.exit(1);
});
