# 小龙守夜（闲置护屏）

闲置时在每块显示器上渐暗，原创点阵小伙伴出来散步、聊天、传球、围篝火、围炉煮茶。画面为高密度单色渐变点阵：角色由几何体加光照实时生成（`art.js`），不使用图片素材。桌面端与 PM2 源码服务共用 `desktop-pet/nightwatch/`，默认开启。

| 阶段 | 默认时机 | 画面 |
| --- | --- | --- |
| patrol | 闲置 5 分钟 | 遮罩 88%，开场约六成伙伴到场并直接开一局茶会或篝火；之后约每 45 秒来一位，按屏幕大小最多 4～10 位，大屏可同时有两摊聚会 |
| deep | 再过 10 分钟 | 近乎全黑，整体调暗，点阵时钟每 40 秒换位置 |
| off | 任何键鼠输入 | 像素炸开，约半秒恢复 |

## 运行方式

| 环境 | 启动 | 开关位置 |
| --- | --- | --- |
| Windows 安装版 / 绿色版、macOS 桌面端 | `electron-main.js` 主进程内置，与桌宠开关无关 | 托盘「👾 小龙守夜」 |
| macOS / Windows 上由 PM2 运行的源码服务 | `backend/server.js` 带起一个 Electron 子进程，随主服务启停，不增加 PM2 条目 | 菜单栏 👾 / 系统托盘图标 |
| Linux、Docker、直接 `node server.js` | 不启动 | — |

- 源码方式需要开发依赖里的 Electron，即 `npm install` 时不要加 `--omit=dev`；缺少时只记一行日志。
- 环境变量 `NIGHTWATCH=0` 强制关闭，`NIGHTWATCH=1` 在非 PM2 启动时也开启（仍限 macOS / Windows）。
- PM2 必须运行在已登录的图形会话里。作为 Windows 系统服务或纯 SSH 会话启动时没有桌面，画面不会出现；子进程反复失败 3 次后停止重试。
- 桌面端和 PM2 同时运行时，通过本地套接字只由一方出场，另一方每 30 秒尝试接替。

两端共用设置文件：系统应用数据目录下的 `dragon-nightwatch/settings.json`，字段为 `enabled`、`patrolMinutes`、`deepExtraMinutes`、`theme`（`ice` 冰青、`moon` 月白、`violet` 暗紫、`amber` 琥珀）、`ignoredApps`。修改后立即生效，配色从下一次出场起生效。

## 何时不出场

- macOS：其他应用要求保持屏幕常亮（多数视频、会议）。长期占用该状态的开发工具列在 `ignoredApps`。
- Windows：前台为全屏应用、全屏 3D 或演示模式。窗口化播放的视频识别不到。
- 系统锁屏，或手动暂停期间。

窗口不拦截鼠标，也不改变系统休眠设置。画面会出现在截图和投屏里，这样 MateScreen 等靠抓屏投送的虚拟显示器才能显示。LCD 背光在黑色画面下仍然亮着，本功能主要防残影，不能代替调低显示器亮度。

## 检查

```bash
node --test tests/nightwatch.test.js
NIGHTWATCH=1 NIGHTWATCH_DEMO=1 node -e "require('./desktop-pet/nightwatch/host').startNightwatchHost(); setInterval(() => {}, 1000)"
```

第二条命令以 3 秒出场、再 9 秒全黑、每 5 秒来一位伙伴的节奏演示，需先停掉已在运行的守夜。
