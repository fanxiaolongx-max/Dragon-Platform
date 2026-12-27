#!/usr/bin/env node
'use strict';
// 在运行 Dragon Claw 的机器上管理设备钥匙（docs/device-voice.md）。
// 与服务使用同一数据目录：按服务的启动方式设置 TOOLS_DATA_DIR（桌面版为用户数据目录下的 data）。
//   node scripts/device-key.js create <账号> [设备名称]
//   node scripts/device-key.js list <账号>
//   node scripts/device-key.js revoke <账号> <钥匙 ID>
//   node scripts/device-key.js disable|enable <账号> <钥匙 ID>    丢了先停用，找回来再恢复
//   node scripts/device-key.js alert <账号> <文字>                 给账号的设备发一条提醒
//   node scripts/device-key.js reports <账号>                      设备异常重启后传上来的出错记录
//   node scripts/device-key.js public-url [https://域名 | off]   设备出门后使用的公网地址
const keys = require('../backend/models/device-keys-repository');

function usage() {
    console.error('用法：node scripts/device-key.js create <账号> [设备名称] | list <账号> | revoke|disable|enable <账号> <钥匙 ID> | alert <账号> <文字> | reports <账号> | public-url [https://域名 | off]');
    process.exit(2);
}

async function main() {
    const [command, username, extra] = process.argv.slice(2);
    if (command === 'public-url') {
        const hello = require('../backend/models/device-hello');
        const url = username ? await hello.setPublicUrl(username === 'off' ? '' : username) : await hello.getPublicUrl();
        console.log(url ? `设备出门后使用：${url}（设备下次在局域网连上时生效）` : '没有设置公网地址，设备只能在局域网使用。');
        return;
    }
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
            console.log(`${item.id}  ${item.name}  ${item.hint}  ${item.revoked ? '已作废' : item.disabled ? '已停用' : '有效'}  最近使用：${used}`);
        }
    } else if (command === 'revoke') {
        if (!extra) usage();
        console.log(await keys.revokeKey({ id: extra, username }) ? '已作废。' : '没有找到这把有效的钥匙。');
    } else if (command === 'disable' || command === 'enable') {
        if (!extra) usage();
        const changed = await keys.setDisabled({ id: extra, username, disabled: command === 'disable' });
        console.log(!changed ? '没有找到这把有效的钥匙。' : command === 'disable' ? '已停用。' : '已恢复。');
    } else if (command === 'alert') {
        if (!extra) usage();
        console.log(await require('../backend/models/device-alerts').add({ username, title: extra, body: extra }) ? '已发出，设备空闲时会响。' : '这个账号没有可用的设备。');
    } else if (command === 'reports') {
        const found = await require('../backend/models/device-reports').list({ username });
        if (!found.length) console.log('没有出错记录。');
        for (const item of found.reverse()) {
            console.log(`\n#${item.id}  ${new Date(item.at).toLocaleString('zh-CN', { hour12: false })}  设备 ${item.deviceId}  ${item.kind}  版本 ${item.version}（构建 ${item.build}）  运行了 ${item.uptimeS} 秒`);
            console.log([item.reason, item.trace, item.log].filter(Boolean).join('\n'));
        }
    } else {
        usage();
    }
}

main().then(() => process.exit(0)).catch(error => {
    console.error(error.message);
    process.exit(1);
});
