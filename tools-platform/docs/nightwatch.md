# 动态屏保

闲置时在每块显示器上淡入全屏动画。桌面端与 PM2 源码服务共用 `desktop-pet/nightwatch/`，默认开启。通过「屏保场景」选择动画，再点「立即启动屏保」预览。

| 场景 | 效果 |
| --- | --- |
| 星河 | 银河尘埃带缓慢移动，近景星光独立漂移、闪烁 |
| 深空日出 | 沿行星弧面移动的晨光和星空 |
| 数字雨（默认） | 三层不同速度和亮度的字符流 |

默认闲置 5 分钟启动，再过 3 小时调暗为黑底低亮度时钟。时钟缓慢移动以减少固定残影。键鼠活动后画面淡出，手动启动时提供约 3.5 秒缓冲。

## 角落信息

动画期间用小字显示时间、日期和 Dragon Claw 版本。小字随机出现在四个角落之一，每 40 秒淡出并换到另一个角落。菜单「角落显示时间、版本和额度」可关闭（设置字段 `cornerInfo`）。调暗后只留低亮度时钟。

连接了三方 Agent 时，再列出各自 5 小时和本周的剩余额度；没有数据的不显示。只在动画期间每分钟取一次，沿用额度读取自身的缓存和最小间隔。

额度按本机桌面 Agent 绑定的账号在后端读取，与网页额度栏相同；屏保只收到名称和百分比。

## 运行方式

| 环境 | 启动 | 开关位置 |
| --- | --- | --- |
| Windows 安装版 / 绿色版、macOS 桌面端 | `electron-main.js` 主进程内置，与桌宠开关无关 | 托盘「动态屏保」 |
| macOS / Windows 上由 PM2 运行的源码服务 | `backend/server.js` 带起一个 Electron 子进程，随主服务启停，不增加 PM2 条目 | 菜单栏 ✦ / 系统托盘图标 |
| Linux、Docker、直接 `node server.js` | 不启动 | — |

- 源码方式需要开发依赖里的 Electron，即 `npm install` 时不要加 `--omit=dev`；缺少时只记一行日志。
- 环境变量 `NIGHTWATCH=0` 强制关闭，`NIGHTWATCH=1` 在非 PM2 启动时也开启（仍限 macOS / Windows）。
- PM2 必须运行在已登录的图形会话里。作为 Windows 系统服务或纯 SSH 会话启动时没有桌面，画面不会出现；子进程反复失败 3 次后停止重试。
- 桌面端和 PM2 同时运行时，通过本地套接字只由一方出场，另一方每 30 秒尝试接替。

两端共用设置文件：系统应用数据目录下的 `dragon-nightwatch/settings.json`，字段为 `enabled`、`cornerInfo`、`patrolMinutes`、`deepExtraMinutes`、`scene`（`galaxy` 星河、`orbit` 深空日出、`rain` 数字雨）、`theme`（`ice` 冰青、`moon` 月白、`violet` 暗紫、`amber` 琥珀）、`ignoredApps`。场景和配色在下次启动屏保时生效。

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

第二条命令以 3 秒出场、再 9 秒调暗的节奏演示，需先停掉已在运行的屏保。
