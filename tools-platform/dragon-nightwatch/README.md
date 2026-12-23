# 小龙守夜（macOS 多屏护屏）

闲置时在每块显示器上渐暗，小龙提着灯笼在屏幕之间散步、打瞌睡。独立的原生小程序，由 PM2 管理，不依赖 Electron 桌面版，也不影响 `tools-platform` 服务进程。需要 Xcode Command Line Tools（`swiftc`）。

| 状态 | 默认时机 | 画面 |
| --- | --- | --- |
| patrol | 闲置 5 分钟 | 遮罩 72%，小龙巡逻 |
| deep | 再过 10 分钟 | 全黑，小龙调暗，漂移时钟 |
| off | 任何键鼠输入 | 小龙受惊跳走，约半秒恢复 |

远程控制和 AI 的模拟键鼠也算输入。其他应用声明“保持显示器常亮”时（视频、会议）不出场；长期占着该声明的开发工具列在 `ignoredApps`。实体屏上的画面不会出现在截图里；虚拟屏（如 MateScreen）靠抓屏投送，因此可被截到。遮罩不拦截鼠标点击，也不改变系统的休眠设置。

## 使用

```bash
pm2 start start.sh --name dragon-nightwatch --interpreter bash
```

菜单栏 🐲 可立即守夜、暂停 1 小时、开关自动守夜和调整时间。设置保存在 `com.toolsplatform.nightwatch`；调整忽略名单（整表覆盖，之后重启进程）：

```bash
defaults write com.toolsplatform.nightwatch ignoredApps -array powerd caffeinate Antigravity Claude ChatGPT Codex Cursor Code Electron
```

## 检查

```bash
./start.sh --build-only
build/dragon-nightwatch --self-test        # 判定逻辑
build/dragon-nightwatch --status           # 当前闲置时间与屏幕占用者
build/dragon-nightwatch --snapshot <目录>  # 离屏渲染，不影响屏幕
build/dragon-nightwatch --demo             # 3 秒出场、再 9 秒全黑
```

## 限制

LCD 的背光在黑色画面下仍然亮着，遮罩主要防残影；要减缓背光老化需降低显示器亮度，目前未做硬件亮度控制（DDC/CI）。
