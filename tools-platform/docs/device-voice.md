# 硬件设备语音对话

让没有浏览器、内存很小的硬件设备（首个适配对象：FoloToy AI Passport，ESP32-C3、无 PSRAM）按住说话、与 Dragon Claw 多轮对话：服务端一次完成语音识别 → 对话 → 语音合成，设备只负责录音上传、显示文字和播放 PCM。

## 设备钥匙

设备不保存账号密码，而是用绑定到某个账号的设备钥匙（`dck_` 开头）。钥匙只在创建时显示一次，库里只存 SHA-256 摘要（控制库 `device_keys` 表）。设备每次使用时按账号**当前**的角色和团队鉴权：账号删除后钥匙立即失效。

在运行服务的机器上创建（数据目录与服务一致；PM2/源码部署默认 `backend/data`，桌面版需设置 `TOOLS_DATA_DIR` 为用户数据目录下的 `data`）：

```sh
node scripts/device-key.js create <账号> [设备名称]
node scripts/device-key.js list <账号>
node scripts/device-key.js revoke <账号> <钥匙 ID>            # 永久作废
node scripts/device-key.js disable|enable <账号> <钥匙 ID>    # 停用 / 恢复
```

登录用户也可以通过 API 管理本人的钥匙：`GET /api/device-keys`、`POST /api/device-keys`（`{name}`，返回 `{key, device}`）、`DELETE /api/device-keys/:id`。列表永远不返回明文钥匙。

**配对新设备**：网页「设置 › 硬件设备 › 添加设备」生成一次性配对码（二维码，或复制后粘贴到设备的配网网页），10 分钟内有效、只能用一次，只在内存里，服务重启即作废。

- `POST /api/device-keys/pairing`（`{name, kind}`，眼镜的 `kind` 为 `glasses`，存进 `device_keys.kind`）返回 `{code, expiresAt}`；`GET` 查询 `{state: waiting|done|expired|none}`；`DELETE` 取消。同一账号新生成的会顶掉旧的。
- 配对码：`dcp1;<口令 S>;<局域网 IP:端口>[,<第二个>];<公网域名或空>;`。用 https 域名打开网页时自动带上那个域名，否则用已设置的公网地址；还没设置过公网地址而操作的是超级管理员时顺便保存。设备先试局域网，再试公网。二维码是 `http://192.168.4.1/#pair=<配对码>`，手机连着设备热点时打开就是填好的配网页。
- 「添加智能眼镜」用同一套协议和接口，只是二维码里直接是配对码本身，由眼镜应用（雷鸟 App 里的 Dragon Claw，仓库 dragonclaw-glasses）的「配置 › 扫码添加」扫描，或粘贴配对码。眼镜应用只走公网 HTTPS 地址，不用局域网地址。
- 设备联网后请求 `GET /api/device/pair?id=<HMAC(S, "dragon-pair-v1|id") 前 16 位>&nonce=<32 位十六进制 N>&mac=<HMAC(S, "dragon-pair-v1|request|N")>`，回答三行：`P`、服务器随机数 `M`、公网地址 `U`，其中 `P = HMAC(S, "dragon-pair-v1|reply|N|M|U")`。设备核对 `P` 后算出钥匙 `dck_` + base64url(`HMAC(S, "dragon-pair-v1|key|N|M")` 前 24 字节)。HMAC 都是 SHA-256、十六进制小写，密钥是口令的文本。口令和钥匙都不经过网络。
- 口令不对、过期、已被别的设备用过一律 404。没收到回答时用同一个 `N` 重试，得到同样的回答。

**设备丢了**：网页「设置 › 硬件设备」点「停用」（`POST /api/device-keys/:id/disabled`，`{disabled}`），钥匙立刻失效、正在进行的一轮马上断开；找回来再恢复，设备不用重新配置。

## POST /api/device/voice-turn

- 鉴权：`Authorization: Bearer dck_…`（在登录鉴权之前挂载，路由内校验钥匙并切到账号所在团队）。
- 请求体：16 kHz、16 bit、单声道小端裸 PCM，`Content-Type: audio/L16`（或 `application/octet-stream`），可用分块传输边录边传；0.3–60 秒。也可以用 IMA ADPCM（`Content-Type: audio/x-ima-adpcm`，只有 PCM 的四分之一，适合公网）：4 bit、无块头，整段共用一个状态、初值为 0，每字节先低 4 位后高 4 位（`models/device-adpcm.js`）；这时 `A` 帧也用同样格式，状态从第一个 `A` 帧连续到最后一个。
- 快捷指令：`Content-Type: text/plain`，正文是要问的话（UTF-8，最多 600 字节），跳过识别，`A` 帧固定为 ADPCM。
- 静音：加 `?mute=1` 就不合成语音，没有 `A` 帧。
- 对话归类：距这把钥匙上一轮完成不超过 30 分钟时接着同一个对话，超过 30 分钟自动开新对话。可选头 `X-Device-New-Session: 1` 强制开新对话（设备长按下键）。
- 同一把钥匙同时只能有一轮（否则 429）。设备断开连接就是停止：识别、对话和合成随即中止；断开后马上开始的新一轮最多等旧的 5 秒收尾。整轮最长 150 秒。
- 没人说话的录音不送识别（`device-voice.detectSpeech`，按 20 ms 音量与底噪比较，拿不准时照常识别），识别结果只有标点也按没说话处理，都不会产生对话记录。日志 `[device] no speech` 只记时长和音量，用来校准阈值。

鉴权、格式、长度错误返回 JSON 和 4xx；之后返回 200 和二进制帧流 `application/x-device-voice-frames`，每帧 = 1 字节类型 + 4 字节小端长度 + 负载：

| 类型 | 负载 |
| --- | --- |
| `S` | 状态：`recognizing` / `thinking` / `speaking` / `nospeech`（没听到说话，随后是 `E` 和 `D`） |
| `T` | 识别出的文字（UTF-8） |
| `R` | 回复文字，已去掉 Markdown，适合小屏显示 |
| `A` | 回复语音，16 kHz、16 bit、单声道 PCM，每帧不超过 4096 字节；上传用 ADPCM 时为 ADPCM |
| `E` | 给用户看的错误提示（不含供应商原始错误） |
| `D` | 结束，JSON：`{ok, sessionId, spoken}` |

识别使用平台已配置的语音识别（与对话框语音输入相同的选择与降级）；对话以钥匙所属账号身份走首页 Dragon Claw 链路，附加"简短口语化、不要 Markdown"的语音设备提示，记录进该账号首页的对话列表（页面路径 `/`，与网页首页对话一起显示，可在网页上继续）；合成优先使用「语音生成」技能（voice-creator）同一套 Fish Audio 接口：同一个保险箱密钥 `FISH_AUDIO_API_KEY`、默认音色语彤，直接请求 16 kHz 单声道 PCM 并边收边下发 `A` 帧，设备约 1 秒后开始出声；需要账号有该技能的使用权限。Fish Audio 没有密钥、无权限或出错时，回退到平台的自然语音合成（WAV 在服务端转成 16 kHz 单声道）。两者都失败或格式不是 PCM WAV（例如 MP3）时只发 `E` 并跳过音频，文字照常显示。音频不落盘，日志只记录失败原因。

**自动精简**：回答去掉工具统计后超过 80 字时，再请求一次平台当前模型压成一两句（`models/device-reply-shortener.js`，最多等 8 秒），结尾的客套话直接删掉；只影响 `R` 帧和朗读，对话记录和网页上仍是原文。模型不可用、超时、结果没变短或出现原文没有的数字时用原文；含疑似密钥的回答不再发给模型。问题里明确要“详细、完整、讲故事”等长内容时不精简。为了不念到一半换成短的，需要精简判断的回答等写完才显示和朗读，下面的“边想边念”只用于不精简的长回答。

**边想边念**：回答流式到达时按句切分（`device-voice.takeSentences`，第一句可在逗号处提前切），逐句交给 Fish Audio 合成，最多同时 2 句在合成，严格按顺序下发 `A` 帧（`models/device-speaker.js`）；`R` 帧随流式文本节流更新（后一次是前一次的延长），回答结束再发一次完整文本。某一句合成失败只跳过这一句；一句都没合成出来时才整段回退到平台默认合成。注意：当前模型（gemini-3.1-flash-lite）短回答往往一次整块到达，提速主要体现在长回答上。

**辨认与朗读**：设备发起的对话在 `ai_chat_sessions.origin` 记为 `device`（智能眼镜为 `glasses`），首页侧栏标题前显示 📟（眼镜 👓）（只加在显示上，AI 重新起名不会丢）；回答末尾的「（本轮调用工具 N 次：…）」统计保留在屏幕和网页上，朗读时去掉。

**权限**：设备没有审批界面，设备发起的每一轮都以**完全访问**执行，包括读取密钥、改系统设置、删除工作目录之外的内容等危险类别，全部不弹审批卡（`agent-run-manager.applyDeviceAccess`，只读账号仍只读）。工作目录与网页首页未选目录时相同：账号的隐藏临时目录（系统临时目录下 `dragon-claw-scratch/<账号哈希>`，跨对话保留）。同一对话之后在网页里继续时恢复原来的权限模式，照常审批。`deviceClient` 标记只由 `routes/device.js` 在服务端内部设置，不能经请求体伪造；但拿到设备钥匙就等于拿到该账号在这台主机上的完全访问权，钥匙丢失时立即 `node scripts/device-key.js revoke`。

## GET /api/device/hello（在家走局域网，出门走公网）

设备配置里是局域网地址（`http://`）。每次连上 Wi-Fi，设备先向它提问 `?id=<设备标识>&nonce=<32 位十六进制随机数>`，答案对得上才走局域网；对不上或连不通就改用公网 HTTPS 地址。两边都不发送钥匙，因此陌生网络里碰巧占用同一 IP 的机器拿不到钥匙。

- 摘要 `H = SHA256(钥匙)`；设备标识 = `HMAC-SHA256(H, "dragon-device-id-v1")` 的前 16 位十六进制。
- 回答两行：`HMAC-SHA256(H, "dragon-hello-v1|<nonce>|<IP>:<端口>|<公网地址>")`、公网地址（可为空）。IP 和端口是服务器收到连接的本机地址，必须等于设备实际连的地址，转发来的回答因此无效。
- 不认识的设备或参数不对返回 404。

公网地址在服务器上设置，设备下次在局域网连上时自动记住，不用在设备上填写：

```sh
node scripts/device-key.js public-url https://你的域名   # off 取消
```

## GET /api/device/status（待机屏）

同一把设备钥匙鉴权，返回 UTF-8 文本，每行一条，字段用制表符分隔；设备忽略不认识的行：

| 行 | 字段 |
| --- | --- |
| `T` | 当天已过秒数（服务器时区）、日期文字 |
| `A` | 三方 Agent 名称、5 小时窗口剩余 %、本周剩余 %、恢复时间（20 小时内写时间，更久写日期；本周用完时写本周的）；-1 表示读不到 |
| `M` | 本机占用：名称、已用 %（CPU、内存、系统盘、服务数据所在的外接盘） |
| `F` | 已发布固件的构建标识前 16 位（没发布过就没有这一行）；和设备自己的不同，设备菜单就提示有新版本 |
| `N` | 下一条没看过的提醒：编号、共几条没看、标题（最多 90 字节）；没有就没有这一行 |

额度复用网页顶部额度栏的读取（`desktop-agents/quota`，含本人绑定校验与缓存），超过 2.5 秒先返回上一次的结果。CPU 是两次读取之间的平均值，内存与「活动监视器」同口径。本机占用只返回给管理员账号的设备。成功的轮询不写请求日志。

## 主动提醒

`models/device-alerts.js`，控制库 `device_alerts` 表。设备空闲时每 30–60 秒读一次待机信息，顺带拿到 `N` 行，响一声并显示标题。只给有可用设备的账号记录，一天前的不再提醒，积压时只补最近 5 条。

| 来源 | 条件 |
| --- | --- |
| 定时指令（`/schedule`） | 每次执行完，正文是执行结果 |
| 网页对话 | 超过 2 分钟的一轮结束或出错；设备自己的、定时的、手动停止的不提醒 |
| 磁盘 | 已用达到 95%，每个盘每天最多一次（只有管理员的设备） |
| Agent 额度 | 剩余不超过 10%，5 小时额度每 5 小时、每周额度每天最多一次 |

- `POST /api/device/alert?id=<编号>`（正文为空，可加 `&mute=1`）：返回 `T` 标题、`R` 正文、`A` 声音（ADPCM）和 `D`，并记为看过。
- `GET /api/device/status?seen=<编号>`：设备上直接关掉的，报告看到哪一条，之后只给更新的。

提醒默认发给账号的所有设备；`device_alerts.device_id` 有值时只给那一台。

试一条：设置页每台设备上的「测试提醒」（`POST /api/device-keys/:id/test-alert`，只发给这一台），或 `node scripts/device-key.js alert <账号> <文字>`。

## GET /api/device/voices 与 POST /api/device/voice（音色）

设备菜单里的「音色」。可选的是「语音生成」技能的 12 种官方音色，选择按设备钥匙保存在 `device_keys.voice_id`，只影响这台设备的朗读。

- `GET /api/device/voices`：每行 `<ID>\t<名字>\t<说明>`，正在用的那行以 `*` 开头。
- `POST /api/device/voice?id=<ID>`（正文为空）：用新音色说一句话，返回与对话相同的帧流（`A` 帧固定为 ADPCM），确实出声后才保存；最后的 `D` 帧里 `ok` 表示是否已换上。没有这个音色返回 404。

**合成模型**：依次用 `s2.1-pro-free`、`s3-pro-free`。2026-12-24 实测第一声分别约 0.4 秒和 3 秒，所以后者只作备用：前者报错或 6 秒没出声时换用后者，并在 10 分钟内不再尝试前者。两个都不行才回退到平台默认合成（音色不同）。

## GET /api/device/firmware（在线更新）

在服务器上发布，设备菜单里选「在线更新」安装，不用插 USB：

```sh
node scripts/device-firmware.js publish <FoloToy-AI-Passport.bin>   # 应用固件，不是 -full.bin
node scripts/device-firmware.js show
```

固件放在数据目录的 `device-firmware/`，只留最近两份；发布时检查芯片、项目名、大小（一个固件槽 `0x3E0000`）和文件完整性。两个接口都用设备钥匙鉴权：

- `GET /api/device/firmware?nonce=<32 位十六进制随机数>`：五行文本，依次为签名、版本、字节数、固件文件的 SHA-256、构建标识（ELF 的 SHA-256）。签名 = `HMAC-SHA256(H, "dragon-firmware-v1|<nonce>|<版本>|<字节数>|<SHA-256>|<构建标识>")`，`H = SHA256(钥匙)`。没有发布过返回 404。
- `GET /api/device/firmware/image?sha256=<SHA-256>`：固件内容。

局域网是明文 HTTP，所以设备先验签名（随机数防止拿旧清单冒充），下载后核对 SHA-256，都通过才切换。新固件启动后连上服务器或稳定运行 3 分钟才算确认，否则下次重启自动退回旧固件。

## 验证

```sh
node --test tests/device-voice.test.js
```

端到端：用 macOS `say` 生成中文问句，`afconvert -f WAVE -d LEI16@16000 -c 1` 转成 16 kHz，去掉 WAV 头后 POST 到接口，逐帧解析输出。已在 Gemini 识别 + Gemini 合成下验证：识别约 2.5 秒、对话约 1 秒、合成约 10 秒（合成为主要延迟）。改用 Fish Audio 流式 PCM 后，单独测量首个音频字节约 1 秒。

## 网页实时同步

设备的每一轮都登记在 `models/chat-live-runs.js`（`startDetached`，`origin` 为 `device` 或 `glasses`，不占网页的并行名额）。网页打开着 📟 设备对话时，每 2 秒读一次 `GET /api/ai/device-runs`（只读内存、只含本账号），发现新的一轮就用 `GET /api/ai/sessions/:id/live` 接上：自动补出提问并流式显示回答，点停止也会中止设备这一轮。页面隐藏或断网超过约一分钟时，回来后按历史记录补齐。

页面测试：`node_modules/.bin/electron tests/device-live-browser.cjs`。
