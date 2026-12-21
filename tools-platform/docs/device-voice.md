# 硬件设备语音对话

让没有浏览器、内存很小的硬件设备（首个适配对象：FoloToy AI Passport，ESP32-C3、无 PSRAM）按住说话、与 Dragon Claw 多轮对话：服务端一次完成语音识别 → 对话 → 语音合成，设备只负责录音上传、显示文字和播放 PCM。

## 设备钥匙

设备不保存账号密码，而是用绑定到某个账号的设备钥匙（`dck_` 开头）。钥匙只在创建时显示一次，库里只存 SHA-256 摘要（控制库 `device_keys` 表）。设备每次使用时按账号**当前**的角色和团队鉴权：账号删除后钥匙立即失效。

在运行服务的机器上创建（数据目录与服务一致；PM2/源码部署默认 `backend/data`，桌面版需设置 `TOOLS_DATA_DIR` 为用户数据目录下的 `data`）：

```sh
node scripts/device-key.js create <账号> [设备名称]
node scripts/device-key.js list <账号>
node scripts/device-key.js revoke <账号> <钥匙 ID>
```

登录用户也可以通过 API 管理本人的钥匙：`GET /api/device-keys`、`POST /api/device-keys`（`{name}`，返回 `{key, device}`）、`DELETE /api/device-keys/:id`。列表永远不返回明文钥匙。

## POST /api/device/voice-turn

- 鉴权：`Authorization: Bearer dck_…`（在登录鉴权之前挂载，路由内校验钥匙并切到账号所在团队）。
- 请求体：16 kHz、16 bit、单声道小端裸 PCM，`Content-Type: audio/L16`（或 `application/octet-stream`），可用分块传输边录边传；0.3–60 秒。
- 对话归类：距这把钥匙上一轮完成不超过 30 分钟时接着同一个对话，超过 30 分钟自动开新对话。可选头 `X-Device-New-Session: 1` 强制开新对话（设备长按下键）。
- 同一把钥匙同时只能有一轮（否则 429）。整轮最长 150 秒。

鉴权、格式、长度错误返回 JSON 和 4xx；之后返回 200 和二进制帧流 `application/x-device-voice-frames`，每帧 = 1 字节类型 + 4 字节小端长度 + 负载：

| 类型 | 负载 |
| --- | --- |
| `S` | 状态：`recognizing` / `thinking` / `speaking` |
| `T` | 识别出的文字（UTF-8） |
| `R` | 回复文字，已去掉 Markdown，适合小屏显示 |
| `A` | 回复语音，16 kHz、16 bit、单声道 PCM，每帧不超过 4096 字节 |
| `E` | 给用户看的错误提示（不含供应商原始错误） |
| `D` | 结束，JSON：`{ok, sessionId, spoken}` |

识别使用平台已配置的语音识别（与对话框语音输入相同的选择与降级）；对话以钥匙所属账号身份走首页 Dragon Claw 链路，附加"简短口语化、不要 Markdown"的语音设备提示，记录进该账号首页的对话列表（页面路径 `/`，与网页首页对话一起显示，可在网页上继续）；合成优先使用「语音生成」技能（voice-creator）同一套 Fish Audio 接口：同一个保险箱密钥 `FISH_AUDIO_API_KEY`、默认音色语彤，直接请求 16 kHz 单声道 PCM 并边收边下发 `A` 帧，设备约 1 秒后开始出声；需要账号有该技能的使用权限。Fish Audio 没有密钥、无权限或出错时，回退到平台的自然语音合成（WAV 在服务端转成 16 kHz 单声道）。两者都失败或格式不是 PCM WAV（例如 MP3）时只发 `E` 并跳过音频，文字照常显示。音频不落盘，日志只记录失败原因。

## 验证

```sh
node --test tests/device-voice.test.js
```

端到端：用 macOS `say` 生成中文问句，`afconvert -f WAVE -d LEI16@16000 -c 1` 转成 16 kHz，去掉 WAV 头后 POST 到接口，逐帧解析输出。已在 Gemini 识别 + Gemini 合成下验证：识别约 2.5 秒、对话约 1 秒、合成约 10 秒（合成为主要延迟）。改用 Fish Audio 流式 PCM 后，单独测量首个音频字节约 1 秒。
