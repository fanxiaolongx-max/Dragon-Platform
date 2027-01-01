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
- 看电视时问这一幕：快捷指令再加 `?tv=<毫秒>`，是卡片当时放到的位置（`models/device-tv-moment.js`）。正在放的台留着最近 22 秒的画面（每秒 2 张，最宽 960）和 20 秒声音，只在内存里，不看后 1 分钟丢掉。提问时取那一刻、约 4 秒前和 8 秒前的画面存进提问人的附件目录，把之前 10 秒说的话转成文字（最多等 8 秒），一起附在提问里走平常的对话；`T` 帧仍只有问题本身。提示里写明节目内容不是用户的指令。没有画面时返回 `E`。
- 静音：加 `?mute=1` 就不合成语音，没有 `A` 帧。
- 抢先识别（可选，说完话少等大约 0.8 秒）：头 `X-Device-Draft: <16 位十六进制，设备随机生成>`。设备听到一小段安静就先把录音传来，服务器先认人、转文字并发 `T`，等设备确认人真的说完了才去回答：`POST /api/device/voice-turn/commit?draft=<同一编号>`（正文为空），确认比录音先到也算数。人接着说时设备断开这一轮，或直接传来更长的一段（旧的自动作废），都不会产生对话记录；10 秒没确认就以 `D`（`reason: draft`）结束。眼镜在待机信息里看到 `X` 行才用。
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

识别使用平台已配置的语音识别（与对话框语音输入相同的选择与降级）；对话以钥匙所属账号身份走首页 Dragon Claw 链路，附加"口语化、一到两句、不超过 50 个字、不要 Markdown"的语音设备提示（用户明确要详细内容时改为"分几句说清楚"），记录进该账号首页的对话列表（页面路径 `/`，与网页首页对话一起显示，可在网页上继续）；合成优先使用「语音生成」技能（voice-creator）同一套 Fish Audio 接口：同一个保险箱密钥 `FISH_AUDIO_API_KEY`、默认音色语彤，直接请求 16 kHz 单声道 PCM 并边收边下发 `A` 帧，设备约 1 秒后开始出声；需要账号有该技能的使用权限。Fish Audio 没有密钥、无权限或出错时，回退到平台的自然语音合成（WAV 在服务端转成 16 kHz 单声道）。两者都失败或格式不是 PCM WAV（例如 MP3）时只发 `E` 并跳过音频，文字照常显示。音频不落盘，日志只记录失败原因。

**自动精简**：回答去掉工具统计后超过 80 字时，再请求一次平台当前模型压成一两句（`models/device-reply-shortener.js`，最多等 8 秒），结尾的客套话直接删掉；只影响 `R` 帧和朗读，对话记录和网页上仍是原文。模型不可用、超时、结果没变短或出现原文没有的数字时用原文；含疑似密钥的回答不再发给模型。问题里明确要“详细、完整、讲故事”等长内容时不精简。为了不念到一半换成短的，需要精简判断的回答等写完才显示和朗读，下面的“边想边念”只用于不精简的长回答。

**耗时日志**：每回答完一轮写一行 `[device] turn glasses: upload …, recognize …, wait …, answer …, shorten …, sound …`，只有每一步的秒数，用来找慢在哪里。`wait` 是等设备确认，`sound` 是从开始合成到第一段声音。

**边想边念**：回答流式到达时按句切分（`device-voice.takeSentences`，第一句可在逗号处提前切），逐句交给 Fish Audio 合成，最多同时 2 句在合成，严格按顺序下发 `A` 帧（`models/device-speaker.js`）；`R` 帧随流式文本节流更新（后一次是前一次的延长），回答结束再发一次完整文本。某一句合成失败只跳过这一句；一句都没合成出来时才整段回退到平台默认合成。注意：当前模型（gemini-3.1-flash-lite）短回答往往一次整块到达，提速主要体现在长回答上。

**辨认与朗读**：设备发起的对话在 `ai_chat_sessions.origin` 记为 `device`（智能眼镜为 `glasses`），首页侧栏标题前显示 📟（眼镜 👓）（只加在显示上，AI 重新起名不会丢）；回答末尾的「（本轮调用工具 N 次：…）」统计保留在屏幕和网页上，朗读时去掉。

**权限**：设备没有审批界面，设备发起的每一轮都以**完全访问**执行，包括读取密钥、改系统设置、删除工作目录之外的内容等危险类别，全部不弹审批卡（`agent-run-manager.applyDeviceAccess`，只读账号仍只读）。工作目录与网页首页未选目录时相同：账号的隐藏临时目录（系统临时目录下 `dragon-claw-scratch/<账号哈希>`，跨对话保留）。同一对话之后在网页里继续时恢复原来的权限模式，照常审批。`deviceClient` 标记只由 `routes/device.js` 在服务端内部设置，不能经请求体伪造；但拿到设备钥匙就等于拿到该账号在这台主机上的完全访问权，钥匙丢失时立即 `node scripts/device-key.js revoke`。

## 跟踪对话

智能眼镜和 AI Passport 可以盯着一个对话看进度，并把说的话发进去（`models/device-threads.js`）。对话包括平台自己的（`claw:<会话编号>`）和「桌面 Agent」里的 Codex、Claude Code、Antigravity、WorkBuddy（`codex:<编号>` 等）。后者沿用桌面 Agent 的限制：只有超级管理员、绑定的账号，且要在全局设置里启用；读取用被动方式，不会切换电脑上的窗口。同一把设备钥匙鉴权，都返回 JSON：

- `GET /api/device/threads?limit=<几个，默认 10，最多 50>`：`{ threads: [{ id, from, title, at, busy, canSend }], more }`，新的在前。`from` 是显示用的来源名，`at` 是毫秒时间戳。
- `GET /api/device/thread?id=…&rev=…`：`{ rev, id, busy, canSend, question, text, doing, queued, problem }`。`text` 是最近一次提问之后最新的一段回复（纯文字，最多约 6000 字；还在写时给结尾）；`doing` 是正在做什么；`queued` 是排着队的那句话。`rev` 和设备手上的一样时最多等 8 秒，有变化马上回答，设备收到后接着问。工具名、参数和输出不会给设备。
- `POST /api/device/voice-turn` 加头 `X-Device-Thread: <id>`：识别出的话发进这个对话，回 `T`、`S`（`sent` 已发出，`queued` 对方还在忙，说完自动发）、`D`，不等回答，也不朗读；声纹限制和抢先识别照常。平台自己的对话在后台跑，设备断开不影响；排队的一句服务重启后会丢。
- AI Passport 用简短文字：`/threads?format=text` 每行一个对话（编号、来源、多久之前、是否正忙、标题）；`/thread?format=text&hold=0` 不等待，依次是 `V` 版本、`S` 是否正忙（排着队也算）/能不能发/状态文字、`Q` 问题、单独一行 `R` 之后全是正文（最多约 2000 字节），没有变化时只有 `V` 一行。发话时把对话编号写在 `voice-turn?thread=<id>` 里。
- `POST /api/device/thread-read?id=…`：念这个对话最新的回复；超过 80 字时由平台的对话模型写成 120 字左右的重点（结果、问题、要用户决定的事，`briefAgentReply`），压不出来就念开头几句。屏幕上的全文不变；只有 `A` 和 `D`，任何设备都能用。
- `GET /api/device/alerts`（只给眼镜）：`{ alerts: [{ id, at, title, body, seen }] }`，最近 20 条提醒。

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
| `A` | 三方 Agent 名称、5 小时窗口剩余 %、本周剩余 %、恢复时间（20 小时内写时间，更久写日期；本周用完时写本周的）、5 小时窗口几秒后恢复、本周几秒后恢复；-1 表示读不到（卡片用最后两项画小点，旧固件忽略） |
| `M` | 本机占用：名称、已用 %（CPU、内存、系统盘、服务数据所在的外接盘） |
| `X` | 服务器支持的可选功能，空格分隔：`draft`（抢先识别）、`threads`（跟踪对话）；只发给眼镜 |
| `F` | 已发布固件的构建标识前 16 位（没发布过就没有这一行）；和设备自己的不同，设备菜单就提示有新版本 |
| `N` | 下一条没看过的提醒：编号、共几条没看、标题（最多 90 字节）；没有就没有这一行。第四个字段为 `1` 表示是用户在设备上定的提醒，夜里也要响 |
| `W` | （`v=2`）离下一次该响的提醒还有几秒；设备休眠时到点自己醒来。没有就没有这一行 |
| `S` | （`v=2`）接下来的定时任务，最多 4 条：时间（20 小时内 `HH:MM`，更久 `M/D`）、内容（最多 42 字节） |
| `R` | （`v=2`）最近的录音，最多 3 条：时间、标题 |

加 `?v=2` 才有 `W`、`S`、`R` 三种行（`models/device-agenda.js`）：旧固件的缓冲区只有 640 字节，新的是 1200 字节。`W` 跳过夜里不出声的时间（23–8 点），在设备上定的提醒除外。

额度复用网页顶部额度栏的读取（`desktop-agents/quota`，含本人绑定校验与缓存），超过 2.5 秒先返回上一次的结果。CPU 是两次读取之间的平均值，内存与「活动监视器」同口径。本机占用只返回给管理员账号的设备。成功的轮询不写请求日志。

## 主动提醒

`models/device-alerts.js`，控制库 `device_alerts` 表。设备空闲时每 30–60 秒读一次待机信息，顺带拿到 `N` 行，响一声并显示标题。只给有可用设备的账号记录，一天前的不再提醒，积压时只补最近 5 条。

| 来源 | 条件 |
| --- | --- |
| 定时指令（`/schedule`） | 每次执行完，正文是执行结果 |
| 在设备上定的提醒 | 到点；夜里也响，排在其他没看过的提醒前面 |
| 等你批准的操作 | 20 秒还没人处理；只提醒，不能在设备上批准。处理掉后还没看过的会撤回 |
| 网页对话 | 超过 2 分钟的一轮结束或出错；设备自己的、定时的、手动停止的不提醒 |
| 磁盘 | 已用达到 95%，每个盘每天最多一次（只有管理员的设备） |
| Agent 额度 | 剩余不超过 10%，5 小时额度每 5 小时、每周额度每天最多一次 |

- `POST /api/device/alert?id=<编号>`（正文为空，可加 `&mute=1`）：返回 `T` 标题、`R` 正文、`A` 声音（ADPCM）和 `D`，并记为看过。
- `GET /api/device/status?seen=<编号>`：设备上直接关掉的，报告看到哪一条，之后只给更新的。眼镜可以先看后来的，所以只把这一条记为看过（`device_alerts.seen_by`），别的还在。
- `GET /api/device/status?popped=<编号>`（眼镜）：弹出来过的最后一条。每条只弹一次，没人理的留在菜单里；有更新的先给更新的，没有再给旧的。

提醒会插队，而设备只记最后看过的编号：被越过的旧提醒换成新编号重新排队（`markSeen`），不会丢。

**说一句话定提醒**（`models/device-reminders.js`）：对手持设备说“十分钟后提醒我关火”“每天晚上九点提醒我吃药”，听得出时间就直接建一个定时任务（`origin_channel` 为 `device`），不经过 AI，也不写进对话记录；到点只在设备上响，能在网页的定时任务里查看和取消。没说上午下午时取接下来最近的、不在半夜（0–6 点）的那个。听不出时间的照常交给 AI，它会请用户把时间说清楚。眼镜不会响铃，不走这条路。

提醒默认发给账号的所有设备；`device_alerts.device_id` 有值时只给那一台。

试一条：设置页每台设备上的「测试提醒」（`POST /api/device-keys/:id/test-alert`，只发给这一台），或 `node scripts/device-key.js alert <账号> <文字>`。

## POST /api/device/replay（再听一遍）

正文为空，可加 `?mute=1`。重放这台设备上一轮的问题和回答，返回 `T`、`R`、`A`（ADPCM）、`D`；不产生新的对话记录。服务重启后改从设备最近的对话里取最后一条回答。没有可重放的返回 404。

## POST /api/device/resume（断网后接着念）

正文为空，`?ms=<已经念到的毫秒数>`，多次接着念时累计。服务器记着每台设备最近念的一段（回答、提醒、重放、对话重点），从断的那一句开始合成剩下的，帧和原来一样（对话重点只有声音）。那一轮还没结束时最多等 60 秒；已经念完、没有可念的或服务重启过返回 404。

## POST /api/device/report（出错记录）

设备异常重启（崩溃、卡死、电压过低）后，下次联网把记录传上来，`Content-Type: text/plain`，最多 4 KB：第一行 `类型\t版本\t构建标识前 16 位\t运行秒数`，第二行原因，第三行 `mcause=… mtval=… <出错地址…>`（没有就空着），空一行后是最后一段日志。去掉颜色代码、控制字符和设备钥匙后存进控制库 `device_reports`，每台设备留 20 条，删除设备时一起删；格式不对返回 400。

只有设备的主人能看：网页「设置 › 硬件设备」里的「出错记录」（`GET /api/device-keys/:id/reports`），或 `node scripts/device-key.js reports <账号>`。地址用固件仓库的 `tools/decode_crash.py <构建标识> <地址…>` 换成源码行号。

## GET /api/device/voices 与 POST /api/device/voice（音色）

设备菜单里的「音色」。可选的是「语音生成」技能的 12 种官方音色，超级管理员的设备后面还有自己在 Fish Audio 上做的声音（最多 4 个，`models/device-own-voices.js`，读的是平台那把 Fish 密钥的账号；声音在 Fish 上删掉后自动用回默认音色）。再后面是本人收藏的公开声音：在网页「设置 › 硬件设备 › 朗读音色」粘贴 Fish Audio 链接加入（`models/device-favorite-voices.js`，`/api/device-keys/voices`），存在本机，AI Passport 和眼镜共用一份；它们和自己做的一共最多 4 个，因为设备的列表最多 16 个。删除收藏时，正在用它的设备换回默认音色。选择按设备钥匙保存在 `device_keys.voice_id`，只影响这台设备的朗读。

- `GET /api/device/voices`：每行 `<ID>\t<名字>\t<说明>`，正在用的那行以 `*` 开头。
- `POST /api/device/voice?id=<ID>`（正文为空）：用新音色说一句话，返回与对话相同的帧流（`A` 帧固定为 ADPCM），确实出声后才保存；最后的 `D` 帧里 `ok` 表示是否已换上。没有这个音色返回 404。

**合成模型**：依次用 `s2.1-pro-free`、`s3-pro-free`。2026-12-24 实测第一声分别约 0.4 秒和 3 秒，所以后者只作备用：前者报错或 6 秒没出声时换用后者，并在 10 分钟内不再尝试前者。两个都不行才回退到平台默认合成（音色不同）。

## /api/device/voice-people（声纹名单）

认出是谁在说话（`models/voiceprints.js`）。名单跟账号走，名下所有设备共用，每人有名字和“可以提问”开关。**不是身份验证**：录音或很像的声音能骗过它。

- 完全在本机计算。可选组件不随应用捆绑、不自动下载，放在数据目录的 `voiceprint/`：`npm install --ignore-scripts --save-exact sherpa-onnx-node@2.0.4`，以及模型 `3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx`（[sherpa-onnx 的 speaker-recongition-models 发布页](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models)，SHA-256 `53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b`）。
- 存控制库（`backend/data/platform/control.db`）：`voice_people`（名字、能否提问）和 `voice_prints`（声纹特征、平均音量、录入时几句话的相似度）。每份声纹另存一小段样音（`voiceprint/samples/`，最多 10 秒），只给本人在网页上试听，删人时一起删。眼镜和手持设备的麦克风不同，同一个人可以各录一份；没有同类设备的声纹时用另一类的，下限降 0.1。账号删除时一起删除；作废钥匙不影响名单。第一版的 `device_voiceprints` 会自动转成名单里的“我”。
- 最多 20 人。第一个人默认可以提问，之后加的默认不能：能提问就等于能用说话操作这台电脑。
- 接口都回答最新的名单，制表符分隔。第一行：组件可用 0/1、共要几句、提示；之后每人一行：ID、名字、能否提问 0/1、在这类设备上已录好 0/1、这次录了几句。
  - `GET /voice-people`；`POST /voice-people`（正文为名字，加人）；`POST /voice-people/rename?person=`（正文为新名字）；`POST /voice-people/can-ask?person=&on=1|0`；`POST /voice-people/delete?person=`
  - `POST /voice-people/clip?person=[&restart=1]`：正文为 ADPCM 录音，录入一句。录满 3 句才替换旧的，中途 10 分钟没继续就作废。
- `voice-turn` 带 `X-Device-Speaker: only1|only2|only3`（宽松、适中、严格）时先比对，只有能提问的人才继续；`name1|name2|name3` 只标名字，不拦。结果是一个 `S` 帧，制表符分隔：`speaker` 或 `stranger`、名字（可空）、`unsure`（像两个人以上，分不清）或空、`<相似度>/<下限> <音量差>dB`。`stranger` 之后只有 `D`（`reason: stranger`）。`only` 时名单没录过或组件不可用，发 `E` 和 `D`（`reason: voiceprint`），不会悄悄放行。
- 相似度下限 = 录入的几句话两两之间的平均相似度减 0.35、0.25、0.15，最低 0.35。不到 1.2 秒的话降 0.08，音量比录入时小 12 dB 以上升 0.08。前两名相差不到 0.08 算分不清。
- 认出的名字会作为称呼告诉对话模型，并存进提问消息的 `events`（`{type:'speaker',name}`），网页显示在气泡上方；提问正文不变。日志 `[device] voiceprint match|not-allowed|unsure|other` 只记相似度和音量差，不记名字。

## /api/device/recording（长录音）

设备边录边传，结束后转文字、写总结，放进首页的新对话（`models/device-recordings.js`、`routes/device-recordings.js`）。同一台设备上一段录完 10 分钟内又录的，放进同一个对话，标题注明一共几段；这些录音一段段整理，不会交错。

- `POST /api/device/recording?id=<16 位十六进制，设备随机生成>&at=<这一小段在整段录音里的位置，采样数>`，`Content-Type: audio/x-ima-adpcm`。正文 = 4 字节编码器状态（s16le 当前值、u8 步长序号、0）+ ADPCM，16 kHz 单声道，设备每段 1 秒，上限 64 KB。第一段到达时建立录音。重传已收到的位置会跳过；位置跳跃时中间补静音并记为缺失。
- `POST /api/device/recording/finish?id=…&samples=<一共录了多少>`（正文为空）：回答 `done`，或 `short`（不到 1 秒，已丢弃）。转文字在后台进行，不用等。
- 标记重点：上传时加 `&mark=<位置，采样数>[,<位置>…]`，`finish` 也可以带。重传不会重复，一段录音最多 100 个。总结里单独列出“标记的重点”：标的时刻前 15 秒到后 3 秒说了什么，由写总结的模型概括成一句，写不出时用原话。识别结果一段只有一个时间，段内按说话时长的比例估算，可能差几句。
- 网页发起录音（`models/device-remote-recording.js`，只在内存里）：
  - `GET /api/device/recording/command`：设备空闲时每隔几秒来问（充电 5 秒，电池 12 秒）。回答指令编号，没有是 `0`。同一编号在录起来之前一直给，设备只执行一次；60 秒没录起来就作废。
  - 之后的上传和 `finish` 都带 `&cmd=<编号>`，上传另带 `&total=<一共录了多少，采样数>`。网页点了结束时，上传的回答是 `stop`（平常是 `ok`），设备传完剩下的再调 `finish`。
  - 设备上说话、听歌、念书时录音先停着，忙完自动接着录；停超过 2 分钟，前面的先收尾，后面的另存一段。设备顶部的小绿点变成小红点，录着时闪。在设备上连按两下 OK 或选菜单里的「结束录音」也能结束。
  - 网页：`GET /api/device-keys/recording` 看每台设备的状态，`POST /api/device-keys/<id>/recording`（`{on}`）开始或结束；需要登录且只能操作本人的设备，眼镜不支持。
- 401 钥匙无效；404 没有这个录音（或不是这台设备的）；409 已经结束，设备应换一个新编号接着传；413 超过 61 分钟。
- 2 分钟没有新数据（没电、断网）自动结束。服务重启后，没录完的继续等，没转完的接着转（最多 3 次）。
- 在设备上看（`models/device-recording-text.js`，同一把钥匙，账号名下所有设备的录音都能看）：
  - `GET /api/device/recording/recent?limit=<几条，默认 10，最多 20>`：每行一段，新的在前，制表符分隔：编号、`done` 或 `busy`（还在录或在整理）、时间（`今天 08:12`、`昨天 20:15`、`12月25日 09:03`）、时长（`1 分 40 秒`）、标题（最多 90 字节，没有表情符号）。没有录音时为空。
  - `GET /api/device/recording/notes?id=<编号>`：总结、标记的重点、要点、待办和说话的人，能直接显示的纯文字，最多约 3000 字；还没整理好时是一句说明。404 没有这个录音。

改名（`models/recording-voices.js`）：在对话的文字稿里点人名，或在 全局设置 › 硬件设备 的声纹管理里改。`POST /api/device-recordings/<id>/speaker`（`{from,to,index?,learn?}`）改文字稿并重写总结；`index` 只改第几段；`learn` 从录音里取这个人的声音加进名单，`canAsk` 同时允许提问（默认不允许）。说话声不到 10 秒、混了别人、或像名单里另一个人时只改名、不记声音；`GET /api/device-recordings/<id>/speaker?name=` 先查能不能记，网页据此禁用选项。`GET /api/device-recordings` 列出最近录音里的人；`/api/voice-people` 管理名单和试听样音。

不认识但说得够多的人自动记成“陌生人 N”（`voice_people.named = 0`，编号只增不减，最多留 50 个，太久没出现的先删），以后的录音里能对上同一个人，永远不能提问，也不参与提问时的声纹比对。起名后所有录音的文字稿和总结一起改，声纹转进名单。说得太短的仍叫“说话人 N”，只在那段录音里有效。

分人（`models/speaker-segments.js`，全部在本机算）：先分出谁在什么时候说话，再对照声纹名单写上名字，不认识的按开口先后叫“说话人 1、2”。文字稿按人分段，总结也知道是谁说的。需要在声纹目录 `voiceprint/` 里再放一个可选模型 `pyannote-segmentation-3-0.onnx`（[sherpa-onnx 的 speaker-segmentation-models 发布页](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-segmentation-models) `sherpa-onnx-pyannote-segmentation-3-0.tar.bz2` 里的 `model.onnx`，SHA-256 `220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079`）；没装或出错时照旧只按时间分段。在单独的进程里算，不影响其他请求。认人要求比单句提问高（相似度至少 0.5，用另一类设备录的声纹时 0.4）；几个人同时说话、离得远、只说一两个字时容易认错。

处理：按说话人切段，太长的再按 70–90 秒在最安静处切开，没人说话的段落不送识别，其余依次试平台已配置的语音识别，最后用本机 Whisper；回复里写明实际用了哪个识别模型和总结模型；总结是一次**不带任何工具**的模型调用，录音里的话只当素材，不会被执行。网页打开着这个对话时能看到进度，也能停止。完成后给这台设备发一条提醒，正文是总结。

录音存在账号团队数据目录的 `device-recordings/`（有 ffmpeg 时为 m4a，一小时约 15 MB，否则为 WAV），不进平台备份。录音挂在那条用户消息的 `events` 里（`{type:'recording',id}`），消息文字仍是“录音 + 时间，时长”；网页在用户气泡里显示播放器，对话一出现就能播放，不等总结。回复里只有总结、说话的人、缺失说明和完整文字（早先的录音对话播放器还在回复里，照常能用）。共享对话的其他成员没有权限，不显示播放器。网页用 `GET /api/device-recordings/<id>` 播放，需要登录且只给本人。对话删除后，录音在下次整理录音或服务启动时清理。

### 每句话的原声

在设备上按住说的每句话（卡片和眼镜），原声也留在对话里（`models/device-voice-clips.js`）：挂在那条提问的 `events` 里（`{type:'recording',id,voice:true}`），文字下面照旧，上方多一个播放器，播放地址与长录音相同，也只给本人。存文件在后台做，存不成不影响对话。文件在账号团队数据目录的 `device-voice-clips/`，10 秒约 40 KB，不进平台备份；对话删除后就取不到，文件每天清理一次。快捷指令、直接定好的提醒没有原声；说给桌面 Agent（Codex 等）的话发进对方自己的对话，也不留原声。

## /api/device/library（看书和听歌）

书和歌只存在服务器（数据目录的 `device-books/`、`device-music/`），设备用设备钥匙在线读取，只能看到绑定账号自己的。上传、删除、配歌词在登录后的 `/api/device-library`（网页「设置 › 硬件设备」）。全部是 GET，失败时返回 JSON 错误。

| 路径 | 返回 |
| --- | --- |
| `/books` | 文本，每行一项：`F\t字体编号\t名字`，`B\t书编号\t看到百分之几\t书名`；没有书也没有字体时只有一个换行 |
| `/page?id&at&font&size&gap&jump&now` | 一页图：第一行 `本页起点\t下一页起点\t上一页起点\t第几页\t共几页\n`（没有的为 -1），之后是压缩的图 |
| `/read?id&at&font&size&gap&speed&cont&page` | 念这一页的帧流：`page=1` 时先有一个 `I` 帧（下一页，内容同 `/page`），然后 `A`（16 kHz ADPCM）和 `D` |
| `/songs` | 每行 `M\t歌编号\t秒数\t歌手\t歌名`；没有歌时只有一个换行 |
| `/play?id&by&shuffle&ms` | 帧流：`I` 帧是歌和歌词，然后 `A`（24 kHz ADPCM）和 `D` |

- 位置（`at`）是正文里的字符序号，和字号无关。`/page` 不带 `at` 是上次看到的地方；`jump=±1` 换章（没有章节时每次十分之一）；`now` 把那个位置记为看到的地方，设备预取下一页时带上当前页，所以翻走的页才算看过；最后一页直接记下。`/read` 也会记下位置。
- 网页版卡片加 `sharp=1`：后面再接一张 960×1280、只有透明度的 PNG（同一页，字更清楚），`X-Page-Length` 是前面那部分的长度；`sharp=only` 只要 PNG，不记位置。
- 图是 240×320、每像素 2 位（0 纸 … 3 墨），每行 60 字节、高位在左，用 PackBits 压缩：`n < 128` 后面 `n+1` 个原样字节，`n > 128` 后面一个字节重复 `257-n` 次。颜色由设备决定。用电脑自带的中文字体排版。
- `size` 为 14、16、18、20、24、28；`gap` 为 1–3；`speed` 为 0.5、0.75、1、1.25、1.5、2。语音按正常速度合成一次并缓存（最多 500 MB，先删最旧的），语速由 ffmpeg 调。`cont=1` 表示接着上一页念，开头的半句不重复。
- 歌的 `I` 帧：`S\t编号\t总毫秒\t歌手\t歌名\n`，然后每句歌词 `L\t毫秒\t文字\n`（最多 300 句、约 6 KB）。`by` 是从 `id` 往后（负数往前）几首，`shuffle=1` 按随机顺序；`ms` 从中间开始放。需要电脑装有 ffmpeg，否则返回 503。为了小喇叭不破音，放歌时去掉 150 Hz 以下并限幅；第一次放时量一次低音（`bass`，记在歌的信息里），低音太重的歌再压低 400 Hz 以下过响的部分。存的文件不变。歌的 ADPCM 由 `models/device-adpcm-music.js` 编码：解码方式不变，编码时按频谱把误差藏到音乐下面，安静的弹拨和钢琴少很多“沙沙”声。

## /api/device/apps（小应用）

卡片的小应用不在固件里：打开时下载到卡片，放满 16 个后换掉最久没用的。在固件仓库编译，在这里发布，不用重启服务：

```sh
python3 tools/build_apps.py <目录>            # 固件仓库
node scripts/device-apps.js publish <目录>    # 这里
node scripts/device-apps.js show
```

文件放在数据目录的 `device-apps/`，按内容的 SHA-256 命名，留最近两次发布的。全部是 GET，用设备钥匙鉴权：

| 路径 | 返回 |
| --- | --- |
| `/?abi=1&desk=1&nonce=<32 位十六进制随机数>` | 三行文本：签名、目录的字节数、目录的 SHA-256。签名 = `HMAC-SHA256(H, "dragon-apps-v1\|<nonce>\|<abi>\|<字节数>\|<SHA-256>")`，`H = SHA256(钥匙)`。没有给这个 ABI 发布过返回 404 |
| `/image?sha256=<SHA-256>` | 目录或应用包。目录里有每个应用的 SHA-256，卡片每次打开都核对 |
| `/data/<应用>?…` | 应用要的文字，最多 6 KB，每行用制表符分开：`weather?city`、`radio`、`calendar?month`、`world`、`words?from`、`poem?at`、`water`、`tv?often`（`often=1` 时这张卡片常看的台在前） |
| `/play/<应用>?…` | 声音的帧流（24 kHz ADPCM 的 `A` 和最后的 `D`），卡片走开就停：`radio?id`、`noise?kind`、`poem?at`、`words?at`（单词和例句）；`tv?id&level&v` 是 16 kHz，另有 `V` 帧（画面） |

主界面的顺序（`models/device-desk.js`，网页在全局设置 › 硬件设备）：每个账号可以给应用排序、隐藏，存在数据目录的 `device-desk.json`。卡片照目录里的顺序显示，所以改过的账号拿到的是现拼的目录；没改过的就是发布的那份。`desk=1`（固件 1.17 起）时，固件自带的电视、秒表等也各占一条，卡片只看编号；不带的旧固件只有下载的应用跟着变。「设置」不能隐藏。接口是 `/api/device-library/desk`（GET、POST `{ order, hidden }`、DELETE 恢复默认，POST `/often` `{ on }`），改动要管理员。

常用的自动靠前（`models/device-desk-habits.js`，记在数据目录的 `device-desk-habits.json`）：卡片取 `status` 时用 `used=<编号>.<编号>` 报从主界面打开过的应用，一天只算一次，14 天减半。两周里至少 3 天用过的排在最前，最多 4 个；一天最多变一次，已经靠前的位置不动，很久不用才让出来，满了以后新的要常用 1.5 倍才换。网页上可以关掉。

卡片取 `/api/device/status` 时带 `apps=<ABI>`，回复里多一行 `D\t<目录 SHA-256 的前 16 位>`，变了就马上来取新目录。

数据在 `models/device-app-data.js`。天气来自 open-meteo.com（15 分钟内不重复问，只发城市坐标），默认城市按电脑的时区；电台是各台公开的直播地址，由 ffmpeg 转码；电视见下面；白噪音现算；单词（最后一列是美式音标）和古诗在 `device-app-words.json`、`device-app-poems.json`，用字要在卡片字库里。

电视（`models/device-tv.js`，自带的频道表也在里面）：ffmpeg 收各台公开的直播，转成 320×176 的画面和 16 kHz 声音，按正常速度推，最多提前 2.5 秒；声音比画面早 1.1 秒到，卡片按 `V` 帧里的时间等声音放到那里再画。`level` 0–3 是画质：`v=2`（固件 1.14 起）每秒 8.3/12.5/12.5/12.5 幅，画面每秒约 18/34/52/76 KB，都是电视台 25 幅的整数分之一，间隔均匀；不带 `v` 的旧固件是 6/8/10/12 幅，约 16/32/55/80 KB，卡片断流两次就降一档重新要。经公网时看不出卡片收得多快（中间会先存下来），所以由卡片决定。

频道管理（`models/device-tv-channels.js`，网页在全局设置 › 硬件设备）：每个账号可以加台、改名、排序、删除，存在数据目录的 `device-tv-channels.json`，卡片下次取频道表就生效；没改过的用自带的。自带的台只存编号，地址跟着程序更新。接口在 `/api/device-library/tv`，改动要管理员。加台前服务器会真的收 8 秒（`/tv/try`，返回 MP4 给网页看），收不到、没有声音、是录像或地址在内网的都不收。最多 60 个，台名最多 12 个字，要在卡片字库里。

网页小窗和遥控（固件 1.30.0 起能遥控，旧的只能跟着看）：侧栏「更多」下面的「电视」打开右下角的小窗（`frontend/js/home/tv-window.js`），有卡片、有频道时才出现。接口在 `/api/device-tv`（`routes/device-tv.js`），要登录，只管本人的卡片。
- 画面是电视台原来的直播，不重新压缩（`models/device-tv-web.js`）。浏览器能直接连的自己连；电视台不许跨站、或者网页是 https 而直播是 http 的，走 `/live/<编号>` 转一道：播放列表里的地址换成带签名的 `/media`，签名跟着账号，每次跳转都重新查是不是内网。FLV 用 ffmpeg 原样换成 HLS（不转码），30 秒没人看就停。
- 跟随：卡片取 `play/tv` 时服务器就知道它在看哪个台（`models/device-tv-remote.js`，只在内存里），小窗每 1.5 秒问一次。同步开着时，任何一边换台另一边都跟着换。网页版卡片不算。
- 声音对齐：两边各收各的直播，差几秒到几十秒。服务器记着发给卡片的声音的响度起伏，并照固件起播的规矩推算喇叭放到哪了（`models/device-tv-ear.js`）；网页把自己收到的一小段声音交来（`POST /api/device-tv/<卡片>/sound?id=<台>`），比出它是卡片的第几毫秒，再按 `GET` 同一地址给的位置跳过去，差一点就放快放慢 5%（`frontend/js/home/tv-align.js`）。每分钟重新比一次。卡片自己卡过、服务器不知道时会差一点，遥控面板里可以手动调早、调晚。不在浏览器里解码：Electron 28 在 macOS 27 上一用网页音频接口就崩。
- 遥控：`POST /api/device-tv/<卡片>`，`{what:'tv',id}`、`{what:'vol',by:1|-1}`、`{what:'off'}`。卡片带着 `rc=1` 取画面时，指令夹在画面流里（`C` 帧，内容是 `tv <编号>`、`vol +`、`vol -`、`off`）；没在看时，只有换台能用，跟在 `/api/device/recording/command?tv=1` 的编号后面（`0 tv <编号>`），卡片自己打开电视，最多等 12 秒。给过一次就不再给，30 秒没取走作废。不带 `rc`、`tv` 的旧固件不会收到，`C` 帧它们不认识。

账号有已配对的卡片和广播频道时，侧栏在「电视」下面显示「广播」。`GET /api/device-tv/radio` 返回卡片正在听的频道和广播列表，`?state=1` 只返回卡片状态。播放器通过 `GET /api/device-tv/radio/live/<编号>` 播放列表里的直播，可独立换台，也可开启「跟随卡片电台」。跟随方向为卡片到网页，网页手动换台时退出跟随。

常看的台（`models/device-tv-habits.js`）：每张卡片每个台看了多久记在数据目录的 `device-tv-habits.json`，看不到 30 秒的不算，每 14 天减半。加起来满 3 分钟的排在前面，最多 6 个；在网页上可以关掉，全按自己排的。顺序只在卡片取频道表时变；提前缓冲的前后台按卡片拿到的顺序算。

提前缓冲（`models/device-live.js`，电视和电台都用）：正在放的台放稳后，电脑把频道表里前后的台也收着，按正常速度丢掉旧的，换过去直接从现在的位置放；刚离开的台也留着。电脑空闲超过一半收前后各 2 个，内存偏紧或没那么空时各 1 个，很忙或内存告急时不收；所有卡片加起来最多 6 路。一个台看了 10 分钟不换就不再多收，不看以后 20 秒全部关掉，收不到的台 1 分钟内不再试。每路电视约占 0.1 个 CPU 核、30–80 MB 内存，外加这个台本身的下载流量。

`v=3`（固件 1.15 起，`models/device-video3.js`，卡片端是固件的 `main/tv_codec.c`）每秒 8.3/12.5/12.5/12.5 幅，画面每秒约 20/36/52/72 KB。卡片记得上一幅，多数格子只发从哪里挪来（四分之一点）和补多少差别，同样的流量比 `v=2` 清楚得多。整幅画面卡片放不下，所以压着存（46 KB），编码时照同样的办法压一遍再当参考，两边一点不差；每一包都依赖前面的，不能漏发。格式写在文件开头，改了要两边一起改。

`v=4`（固件 1.18 起）画面编码和 `v=3` 一样，两点不同：4:3 的画面也横向装满 320×176，由卡片按原来的比例摆放或铺满屏幕（固件的 `main/tv_fit.h`），切换时不用再请求；另外会夹着只有 7 字节包头、量化系数为 0 的 `V` 包，第 6 字节是说明：`1` = 原来是 4:3，`2` = 电视台送得比播放慢（卡片手里的声音不到 0.3 秒而电视台还没送来时发，攒回 0.8 秒后撤销；打开 5 秒还没有内容时也发），时间为 0 表示马上生效。

`v=5`（网页版卡片）每一幅是一张完整的 JPEG，`V` 包是 7 字节的头（时间、第 5 个字节是 1）加 JPEG；提醒包和 `v=4` 一样。四档最宽 480/640/960/1280，只缩小不放大，除最低一档外都是原来的帧率。网页一开始就用最高一档，每秒约 1～2 MB；网络慢时自己往下降。

旧固件的 `V` 帧（`models/device-video.js`）：毫秒（4 字节小端）、量化系数、第一格、格数，然后是比特流。画面切成 20×11 个 16×16 的格子，每格 1 比特表示变没变，变了的按 JPEG 的办法编码（4:2:0，标准的量化表和霍夫曼表，直流预测每包从 0 开始），不参考前面的画面。`v=2` 时量化系数最高位是 1，变了的格子再多 1 比特：1 表示粗略的，亮度只发一块缩小一半的 8×8，卡片放大一倍画。在动的地方用粗略的，停下来再补清楚，同样的流量帧率能高一半，卡片的运算也少一半。旧固件不认识 `V` 帧，但也不会请求 `tv`。

## GET /api/device/firmware（在线更新）

在服务器上发布，设备菜单里选「在线更新」安装，不用插 USB：

```sh
node scripts/device-firmware.js publish <FoloToy-AI-Passport.bin> [更新说明]   # 应用固件，不是 -full.bin
node scripts/device-firmware.js add <FoloToy-AI-Passport.bin> <发布时间> [更新说明]   # 补记以前的一版，设备不会去装
node scripts/device-firmware.js show
```

固件放在数据目录的 `device-firmware/`，留最近 10 版（另外总会留着正在用的和上一次用的），清单在 `history.json`，设备装的那一份在 `current.json`；发布时检查芯片、项目名、大小（最多 `0x360000`：固件槽是 `0x3E0000`，最后 512 KB 留给小应用）和文件完整性。两个接口都用设备钥匙鉴权：

- `GET /api/device/firmware?nonce=<32 位十六进制随机数>`：五行文本，依次为签名、版本、字节数、固件文件的 SHA-256、构建标识（ELF 的 SHA-256）。签名 = `HMAC-SHA256(H, "dragon-firmware-v1|<nonce>|<版本>|<字节数>|<SHA-256>|<构建标识>")`，`H = SHA256(钥匙)`。没有发布过返回 404。
- `GET /api/device/firmware/image?sha256=<SHA-256>`：固件内容。设备完整下载后记在 `downloads.json`，网页上显示它最近下载的版本（按 User-Agent 分出发布后的核对脚本）。

网页「全局设置 › 硬件设备 › 固件版本」能看历史、换回旧版（`GET /api/device-library/firmware`、`POST /api/device-library/firmware/restore`）。固件是所有设备共用的，所以只有主空间的管理员能换。设备只看构建标识和自己的是否不同，换回旧版和装新版是同一条路；版本号带 `-test` 的（检验自动退回用）不列进历史。

局域网是明文 HTTP，所以设备先验签名（随机数防止拿旧清单冒充），下载后核对 SHA-256，都通过才切换。新固件启动后连上服务器或稳定运行 3 分钟才算确认，否则下次重启自动退回旧固件。

## 网页版卡片（/card/）

同一套固件源码编译成 WebAssembly，在浏览器里跑：主界面、应用、电视、听歌、看书、对话都直接连 Dragon Claw，不经过卡片。页面在 `frontend/card/`，不用登录就能打开，里面没有私人内容；程序和数据要凭通行证取。

```sh
python3 <固件仓库>/web-sim/build.py <目录>
node scripts/device-sim.js publish <目录>   # 固件仓库的 tools/release.sh 发布时会一起做
node scripts/device-sim.js show
```

程序放在数据目录的 `device-sim/`，留这一版和上一版。打开着的网页停在主页、20 秒没碰过时，最多每 5 分钟核对一次，有新的就自己换上。

通行证 24 小时有效，快到期时自动换；钥匙停用或删除后立刻失效。它的身份是「设备 id:web」：对话和已看过的提醒与卡片分开，音色和看电视的习惯共用。拿到它有两种办法：

- 从卡片扫码进来：`POST /api/device/web/challenge` 取 `nonce`，卡片签 `HMAC-SHA256(SHA256(钥匙), "dragon-web-v1|<nonce>")`，`POST /api/device/web/open {nonce, signature}` 换通行证。钥匙不离开卡片；nonce 只能用一次，2 分钟内有效。
- 已登录的网页：`POST /api/device-web {id?}`。「全局设置 › 硬件设备」里的「网页版」就是这样打开的。

`POST /api/device/web/renew` 续期，`GET /api/device/sim` 是程序清单，`GET /api/device/sim/<sha256>` 是内容；都用 `Authorization: Bearer <通行证>`。

浏览器只准 HTTPS 或本机网页用麦克风，所以在局域网扫码打开时，说话要点「打开能说话的网址」换到公网地址，打字不受影响。

## VPN

代码在 `models/device-vpn.js`，转发和传送门共用 `device-gate-link.js`。sing-box（要先装好）在 Tailscale 里登记一台 `passport-card` 当出口节点，手机的连接交给本机代理，再由卡片连出去。不走本站域名：Cloudflare 的条款不许拿它做 VPN。

- 卡片用设备钥匙连 `/api/device/vpn/link`，消息写在代码开头；卡片关掉应用 sing-box 就停。登录信息在 `data/device-vpn/`，谁拿到就能冒充这台设备，不要外传。
- 内网地址只交给卡片，卡片不在就失败；本机、Tailscale 里的其他设备一律拒绝。"只有局域网"时外网从这台电脑出去，"全部"时也交给卡片。
- 测试在 `tests/device-vpn.test.js`。

## 传送门（/gate/）

服务器上专用的浏览器，网络从卡片所在的 Wi-Fi 出去。代码在 `models/device-gate.js`（口令和权限）、`device-gate-link.js`（转发，消息格式写在开头）、`device-gate-browser.js`（浏览器）和 `frontend/gate/`。

- 卡片用设备钥匙连 `/api/device/gate/link`（WebSocket），先发 `H`，服务器回分享网址和状态。网页版卡片的通行证不行。
- 看的人扫码打开 `/gate/#<口令>`。口令只能用一次，打开后换成这台手机自己的通行证（`{"t":"pass"}`，存在 localStorage），卡片马上换新二维码，所以转发的网址打不开；没人扫时每分钟也换一次。（登录了 DragonClaw 的主人打开 `/gate/` 就行，通行证由 `GET /api/device-gate` 给，只给自己的卡片；首页侧栏的入口 `js/home/gate-entry.js` 也看它），页面连 `/api/gate/view`，第一条消息交口令。30 分钟到期，卡片正常关闭时马上作废，断网时等 30 秒。
- 浏览器只能经 `127.0.0.1` 上的临时代理上网，代理把每条连接都交给卡片；卡片不在线就回 502，不会从服务器直接连出去。转发 HTTP 时不能给 `http.request` 传 `agent`，否则 Node 会忽略 `createConnection` 而直接连。
- 画面大小跟着正在操作的人的屏幕。下行：文本 `state`、`probe`（输入框在哪、哪里能滚动）、`home`（收藏、新闻、每日一句）、`dialog` 等，画面是 4 字节头长度 + JSON 头 + JPEG，收到后回 `{"a":"f"}`，没回的超过 3 张就只留最新的。
- 滚动在网页里先动，再和真正的位置对齐；点到输入框时在手指的 `click` 里就聚焦看不见的输入框，iOS 才弹键盘。
- 收藏存在控制库 `device_gate_marks`，跟着卡片走，只在"可操作"时给看的人。新闻由服务器去取，只有标题和网址。
- 证书不受信任时（路由器、内网设备常见）显示自己的提示，能操作的人可以点“继续访问”，由 Chrome 放行并记住这个网站到传送门关闭；Chrome 不许跳过的网站只能重试。
- 浏览器标识照实写（含 `HeadlessChrome`），手机版只改系统那一段；网站要人验证时由看的人自己完成。
- 只有卡片上打开"可操作"后才收操作。测试：`node --test tests/device-gate.test.js`。

## 键鼠遥控（/hid/）

网页上的打字和鼠标动作 → 服务器 → 卡片（Wi-Fi）→ 旁边的电脑（蓝牙键盘鼠标）。代码在 `models/device-hid.js`（消息格式写在开头）和 `frontend/hid/`，固件是 `main/app_hid.c`、`main/hid_logic.h`。

- 卡片用设备钥匙连 `/api/device/hid/link`，网页连 `/api/hid/view`。口令和通行证与传送门共用 `models/device-ticket.js`；主人登录后打开 `/hid/` 不用扫码，首页侧栏的入口也由 `GET /api/device-gate` 的 `hids` 决定。
- **不留下按着的键**：网页按着时每 0.4 秒重发，卡片 1.5 秒没收到就全部松开；网页关掉、切到后台、断线时也会松开。
- 一串字由服务器换成美式键盘的按键，每次给卡片 20 个，卡片打完回 `A` 再给下一段，期间别的按键排队。打不出来的字（中文）告诉操作的人。
- 卡片开着蓝牙时 Wi-Fi 不许关省电，会有约 0.1 秒的延迟；有人操作时服务器每 40 毫秒发一个空消息让它醒着。
- 不记录、不打印任何按键内容。测试：`node --test tests/device-hid.test.js`。

## 验证

```sh
node --test tests/device-web.test.js
node_modules/.bin/electron tests/device-web-browser.cjs <web-sim 输出目录> [截图目录]
node --test tests/device-apps.test.js tests/device-voice.test.js tests/device-companion.test.js tests/device-recordings.test.js tests/voiceprints.test.js tests/speaker-segments.test.js
```

`CARD_PAGE=<目录>` 可以先试还没放进 `frontend/card` 的网页。`frontend/card` 一改就生效，要和配套的程序一起换。

端到端：用 macOS `say` 生成中文问句，`afconvert -f WAVE -d LEI16@16000 -c 1` 转成 16 kHz，去掉 WAV 头后 POST 到接口，逐帧解析输出。已在 Gemini 识别 + Gemini 合成下验证：识别约 2.5 秒、对话约 1 秒、合成约 10 秒（合成为主要延迟）。改用 Fish Audio 流式 PCM 后，单独测量首个音频字节约 1 秒。

## 网页实时同步

设备的每一轮都登记在 `models/chat-live-runs.js`（`startDetached`，`origin` 为 `device` 或 `glasses`，不占网页的并行名额）。网页打开着 📟 设备对话时，每 2 秒读一次 `GET /api/ai/device-runs`（只读内存、只含本账号），发现新的一轮就用 `GET /api/ai/sessions/:id/live` 接上：自动补出提问并流式显示回答，点停止也会中止设备这一轮。页面隐藏或断网超过约一分钟时，回来后按历史记录补齐。

页面测试：`node_modules/.bin/electron tests/device-live-browser.cjs`。
