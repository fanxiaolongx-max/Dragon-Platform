---
name: 微信本地库查询
name_en: WeChat Vault
description: 只读查询本机微信 4.x 解密库：最新消息、最近 N 分钟新消息、未读、按人/群看记录（图片自动解码、可在对话里直接显示）、关键词搜索、导出；按会话列出/导出图片、视频、文件、语音（转 mp3/本地转文字）；读取聊天里文件的内容（PDF/Word/Excel/PPT/CSV/文本）；管理实时解密服务
description_en: Read-only queries over the local decrypted WeChat 4.x databases (latest, recent, unread, history, search, export), media listing/export (image .dat decode, video, file, voice to mp3/local transcript), reading chat file contents (read-file) and the realtime decrypt service
workspace: true
order: 20
icon: 💬
---

# 微信本地库查询 / WeChat Vault

> [!IMPORTANT]
> **运行环境前置条件**：本技能仅限在 macOS 宿主机上运行，且本地必须存在已解密的数据库目录 `/Volumes/512G/wechat-local-vault`。
> 在非 macOS 系统（如 Windows、Linux 容器）或未挂载解密盘的环境中，技能已自动停用。严禁在终端中尝试执行 `$W` 脚本或探测本地数据库！

目标：在用户自己的 Mac 上只读查询已解密的微信聊天库，并维护实时增量解密服务。**不发消息、不登录、不联网、不重新抓密钥。**

统一入口（绝对路径，任何工作目录都能用）：

```bash
W=/Volumes/512G/06-工具开发/privacy-policy/tools-platform/backend/agent-skills/wechat-vault/scripts/wechat-vault
```

## 1. 常用查询（先用这些，不要自己拼 SQL）

| 需求 | 命令 |
| --- | --- |
| 最近 N 分钟新消息 | `$W recent 10`（`--format json` 得结构化） |
| 库里最新消息时间 + 最近会话 | `$W latest --limit 10` |
| 未读 / 最近会话 | `$W unread --limit 30` / `$W sessions --limit 20` |
| 某人/某群聊天记录（含图片） | `$W history "Sanyli" --limit 20`，可加 `--start-time "2026-11-12 20:00"` |
| 关键词搜索 | `$W search "配送费" --format text`，`--chat "兰小梅"` 限定会话 |
| 导出聊天 | `$W export "兰小梅" --start-time 2026-10-01 --limit 5000` |
| 联系人/群成员/统计 | `$W contacts --query 关键字`、`$W members 群名`、`$W stats 会话名` |
| 漏回/被@/转账红包 | `$W pending --since 48h --format text` |
| 会话里的图片/视频/文件/语音 | `$W media "兰小梅" --type image --since 48h --view` |
| 读聊天里文件的内容 | `$W read-file "小鼻嘎" --name xlsx`（见第 3 节） |
| 导出媒体、语音转文字 | `$W export-media "兰小梅" --type image --limit 20`；`$W voice-mp3 "Sanyli" --limit 5 --transcribe` |

会话名可写备注、昵称或微信号，模糊匹配取第一个；有歧义先 `contacts --query`。时间都是开罗 UTC+2。`recent`/`latest`/`history` 会先做一次增量同步。

### 256G 历史归档

当用户查已删除的消息或实时库找不到的旧记录时，先运行 `$W archive list`，选删除前的 UTC 版本。不要把不同版本重复计数。归档查询使用主账号的独立快照，普通查询缺少图片、文件、视频时会尝试已挂载的归档。

- `$W archive history "会话名" --limit 20` 查询最新快照。
- `$W archive --at 20261223T181232Z search "关键词" --format text` 查询指定历史版本。以本机实际版本号为准。
- `$W archive --at 20261223T181232Z media "会话名" --type image --view` 从归档读取媒体。
- 快照只覆盖成功归档时已有的记录。媒体按相对路径查找，同路径的旧文件另存于 versions，未下载的原件无法补回。不要将归档当作可直接导入微信的官方备份。

本机微信进程使用独立的 `PM2_HOME=$HOME/.local/share/wechat-archive/pm2`。管理时先设置这个环境变量，或直接用 `$W status`。登录任务为 `com.dragon.wechat-archive`。wechat-realtime 同步到 512G，wechat-archive 每轮完成后等 10 分钟，失败等 60 秒。两块盘都需在线。本机已启用 30 天附件保留策略，见下方说明。手动检查可在 scripts 目录用对应虚拟环境执行 `python wv_archive.py verify`，它校验最新数据库和媒体索引内全部文件。

每天本地时间首次成功归档后，watch 进程按 `~/.local/share/wechat-archive/retention.json` 检查指定主账号。只有 30 天以上未修改且创建、元数据变更也超过 30 天的 msg/attach、msg/video、msg/file 普通附件才进入候选。跳过隐藏文件、下载临时文件、无法解码的图片和未全部满足条件的硬链接。删除前验证挂载卷、512G 恢复副本、最新数据库快照、媒体目录索引和候选文件 SHA-256。校验失败时保留本机文件，后续重试。手动 sync 和 verify 不清理。用 `$W status` 查看上次完成日期和清理统计。暂停清理可在停止归档进程后移走 retention.json，再启动归档进程。不要删除 unlock、volume.json 或外接盘恢复副本。

加密镜像为 `/Volumes/256G/WechatArchive.sparsebundle`，虚拟容量 50 GiB。保留本机 `~/.local/share/wechat-archive/` 中的解锁文件和卷配置，恢复副本位于 `/Volumes/512G/.wechat-archive-recovery/`，禁止打印或上传解锁内容。保留平台图片解码配置。不要直接拔盘，先暂停归档任务并卸载镜像。低于 3 GiB 余量会暂停写入，无自动淘汰。检查 512G 实时日志目录下的 archive.out.log 和 archive.err.log 确认最近一轮成功。

> [!TIP]
> **查“今天谁找我了 / 今天消息”的正确做法**：
> - `$W recent N` 是按**最近 N 分钟滚动查询**，不是按自然日零点切分；直接跑 `recent 1440` 在凌晨或跨天时会把昨天一整天混进来，且结果极长易被截断。
> - 查“今天”时，先结合当前时间（或先跑 `$W latest --limit 20` 看 `now_cairo` 与最新会话），按**从今天 `00:00` 到现在的分钟数**调用 `$W recent <分钟数>`，或对重点会话用 `$W history "会话" --start-time "YYYY-MM-DD 00:00"`。
> - 输出超长被保存成文件时，回答前必须先用 `read_file` 分段读取完整/相关行并核对每条消息的 `time_cairo` 日期，不要只看截断后的开头结尾猜测日期或遗漏中间消息。

## 2. 用户问图片/照片/截图/视频/文件/语音时（必须照做）

1. 跑 `$W history "会话" --limit 20`（或 `recent`/`latest`）。图片消息后面会带 `〔图片 · 高清原图〕 查看: /Volumes/512G/wechat-local-vault/media-cache/<md5>_hd.png`（已自动解码，默认每次最多新解 8 张，`--media-limit 30` 可加大）。只要图片、要更早的：`$W media "会话" --type image --since 7d --view`。
2. **展示给用户**：回复里写 `![Sanyli 11:22 发的图](/Volumes/512G/wechat-local-vault/media-cache/<md5>_hd.png)`，网页会直接显示，点开可放大。路径原样照抄，不要放进代码块。
3. **自己要看懂内容**（用户问"图里是什么/写了啥"）：调用 `view_image`，path 填上面的完整路径。
4. 「仅缩略图」：照样展示，并说明很模糊，要原图请用户在微信里点开这张图，再重新查。「本机没有」：请用户在微信里点开/下载后再查。
5. 视频：`查看:` 是封面图（同样用 `![]()` 显示），`文件:` 是 mp4（写出路径）；只有封面时提醒在微信里播放一次。语音：`$W voice-mp3 "会话" --limit 3 --transcribe`。文件见第 3 节。
6. 有 `查看:` 路径时**不要说看不到图片**；JSON 里对应字段是 `media.view`。

示例：「查看Sanyli消息与图片」→ `$W history "Sanyli" --limit 20` → 摘要文字 + 每张图一行 `![..](查看路径)`。「Sanyli 昨天发的照片」→ `$W media "Sanyli" --type image --since 1d --view`。「最近谁发了图片」→ `$W recent 60`。细节见 `MEDIA.md`。

## 3. 用户问聊天里的文件/文档/表格/合同/PPT 内容时（必须照做）

1. 找文件：`$W history "会话" --limit 30` 或 `$W read-file "会话" --list [--name 关键词] [--since 7d]`。
2. 读内容：`$W read-file "会话" --name 关键词`（取最新匹配，`--pick 2` 换第 2 个）或 `$W read-file "绝对路径"`（路径加引号）。基于输出的内容回答，不要编。
3. 默认最多 20000 字，输出会写总字数；没读完用提示里的 `--offset N` 续读。表格每个工作表列行列数和前 50 行（`--rows 200`、`--sheet 名称`）。扫描件 PDF 自动 OCR（`--ocr on/off`）。
4. **回答末尾必须单独一行写 `本地文件：<绝对路径>`**（输出里的路径原样照抄），任何文件都要，包括 zip/apk/rar 等不支持的格式（说明只能给路径）。显示「未下载」时写 `预期路径：<路径>`，并请用户在微信里点开下载后再问。
5. 支持 PDF、docx/doc/rtf、xlsx/xls/csv、pptx、文本、图片 OCR；细节见 `MEDIA.md`。

示例问法：「小鼻嘎发的那个 Excel 里写了什么」→ `$W read-file "小鼻嘎" --name xlsx`；「康家郡发的合同第 3 条是什么」→ `$W read-file "康家郡" --name docx`；「土耳其群里的 PDF 讲了啥」→ `$W read-file "土耳其公路自驾" --name pdf`。

## 4. 密钥在哪里（Dragon 保险箱）

- 存储：平台保险箱 `backend/data/vault/vault.db`（AES-256-GCM，主密钥 `backend/data/vault/master.key`，600 权限，不进全局备份）。
- 归属账号 `admin`；站点 `https://wechat-db.local`（虚拟站点，已关闭自动填充/自动提交）。
- 每个数据库一条：用户名 = `<wxid>/<库相对路径>`，例如 `anshanfan_1f9b/message/message_0.db`、`anshanfan_1f9b/session/session.db`；密码 = 64 位十六进制 SQLCipher 原始密钥；备注 `微信库密钥 <路径>`。共 25 条。
- 读取：`node scripts/vault_keys.js export`（stdout 输出 `{相对路径: 密钥}` JSON，只允许直接管道给解密进程）。实时服务启动时就是这样取的；取不到才回退 `~/.config/wechat-keys.json`。
- 你可以用：`$W keys list`（只列名字）、`$W keys verify`（与 `~/.config/wechat-keys.json` 逐条比对）。**禁止**把密钥打印到对话、日志或文件；不要调用 `export`/`export-file` 给用户看。

## 5. 数据位置与库结构

- 微信原始库（加密，只读）：`~/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/anshanfan_1f9b/db_storage/`
- 明文库：`/Volumes/512G/wechat-local-vault/decrypted/current/<相对路径>`（含聊天明文，只在本机）
- 配置：`~/.config/wechat-local-vault.json`（`vault_dir`/`decrypted_dir` 必须指向 `/Volumes/512G/wechat-local-vault`）

主要库：`message/message_0..N.db`（聊天，按时间分片，编号最大最新；每会话一张 `Msg_<md5(username)>`）、`session/session.db`（最新/未读）、`contact/contact.db`（联系人/群）、`hardlink`/`media_*`/`message_resource`（媒体）。各库表结构见 `MEDIA.md` 末尾。手写 SQL 时用 `sqlite3 "file:<库>?mode=ro"`，会话表名 = `Msg_` + md5(username)。

## 6. 实时解密服务（pm2：`wechat-realtime`）

- 用 FSEvents 监听消息/会话/联系人/媒体相关的 17 个库及其 `-wal`，去抖 1.5 秒，只解密变化的页并合并 WAL，原位写入明文库；每 60 秒兜底检查一次。
- `$W status`（状态、CPU/内存、最新消息时间差）、`$W logs 50`、`$W restart`、`$W sync`（手动增量一次）、`$W resync`（丢弃页状态整库重建）。
- 配置 `scripts/ecosystem.config.cjs`；日志 `/Volumes/512G/wechat-local-vault/realtime/logs/`；状态 `/Volumes/512G/wechat-local-vault/realtime/status.json`。

## 7. 常见故障

1. **日志 `Operation not permitted`**：pm2 的 node（`/Users/dragon/.hermes/node/bin/node`）没有读微信容器的权限。请用户在「系统设置 → 隐私与安全性 → 完全磁盘访问权限」添加该文件后执行 `pm2 restart wechat-realtime`（不行再 `pm2 update`）。
2. **latest 相差很久**：先看微信本身有没有新写入（原始库 mtime）；微信空闲时可能几分钟才落盘。再看 `$W status` 与日志。
3. **解出来是乱码 / `file is not a database`**：密钥失效（微信重装或换号）。需要用户同意后另行重新抓密钥，再 `node scripts/vault_keys.js import` 更新保险箱并 `pm2 restart wechat-realtime`。本技能不负责抓密钥。
4. **vault_dir 被改**：yichen 的 `decrypt_all_dbs.py` 每次运行都会把配置改回 `~/Library/Application Support/...`。用完把 `~/.config/wechat-local-vault.json` 的 `vault_dir`/`decrypted_dir` 改回 512G；实时服务固定写 512G。用旧脚本整库解密后，执行 `$W resync`。
5. **`database is locked`/偶发 malformed**：服务正在写页，重试一次即可（`recent/latest` 已自动重试）。

## 8. 隐私

- 明文库和导出文件只在本机，不上传、不同步、不发给第三方；回答时只摘录用户要的内容，不整段倾倒聊天。
- 不输出密钥、wxid 等内部标识（工具默认隐藏）；不得把密钥写进 Skill、日志或回复。
- 本技能只读：不发微信、不加好友、不改微信数据；用户要求发消息时说明做不到。

## 9. 媒体细节

`MEDIA.md`（同目录）：消息→文件对应规则、.dat 格式、图片密钥（保险箱 `anshanfan_1f9b/image_aes`、`image_xor`，`$W image-key status`；解不开时 `$W image-key derive --save`，不要打印密钥）、缓存、导出、read-file 细节与限制。
