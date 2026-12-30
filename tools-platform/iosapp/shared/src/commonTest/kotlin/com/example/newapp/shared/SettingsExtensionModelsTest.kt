package com.example.newapp.shared

import com.example.newapp.shared.model.*
import com.example.newapp.shared.util.DragonClawHelpers
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SettingsExtensionModelsTest {
    private val json = DragonClawHelpers.lenientJson

    @Test
    fun decodesDevicesAndPairingPayloads() {
        val listPayload = """
            {
              "devices": [
                {"id": "d1", "name": "我的眼镜", "kind": "glasses", "hint": "a1b2", "createdAt": 1770000000000, "lastUsedAt": 1770000100000, "revoked": false, "disabled": false},
                {"id": "d2", "name": "AI Passport", "kind": "", "hint": "c3d4", "createdAt": 1770000000000, "lastUsedAt": null, "revoked": false, "disabled": true}
              ]
            }
        """.trimIndent()
        val list = json.decodeFromString(DeviceKeysResponse.serializer(), listPayload)
        assertEquals(2, list.devices.size)
        assertTrue(list.devices[0].isGlasses)
        assertFalse(list.devices[1].isGlasses)
        assertTrue(list.devices[1].disabled)

        val pairingStatus = json.decodeFromString(
            DevicePairingStatusResponse.serializer(),
            """{"state":"done","device":{"id":"d3","name":"Passport 2","kind":"","hint":"99aa"}}"""
        )
        assertEquals("done", pairingStatus.state)
        assertEquals("d3", pairingStatus.device?.id)
    }

    @Test
    fun decodesVoicePeopleAndDeviceRecordings() {
        val peoplePayload = """
            {
              "available": true,
              "people": [
                {
                  "id": "p1",
                  "name": "张三",
                  "canAsk": true,
                  "named": true,
                  "prints": [{"source": "glasses", "sample": true}, {"source": "passport", "sample": false}]
                }
              ]
            }
        """.trimIndent()
        val overview = json.decodeFromString(VoicePeopleOverviewResponse.serializer(), peoplePayload)
        assertTrue(overview.available)
        assertEquals(1, overview.people.size)
        assertEquals(2, overview.people[0].prints.size)
        assertTrue(overview.people[0].prints[0].sample)

        val recPayload = """
            {
              "recordings": [
                {
                  "id": "rec_1",
                  "sessionId": "s_1",
                  "title": "会议纪要",
                  "startedAt": 1770000200000,
                  "origin": "glasses",
                  "speakers": [{"name": "说话人 1", "unknown": true, "seconds": 12.5, "count": 3, "at": 1.2, "end": 13.7}]
                }
              ]
            }
        """.trimIndent()
        val recordings = json.decodeFromString(DeviceRecordingsResponse.serializer(), recPayload)
        assertEquals(1, recordings.recordings.size)
        assertTrue(recordings.recordings[0].speakers[0].unknown)
    }

    @Test
    fun decodesDesktopQuotasWithMixedTimestampTypes() {
        val payload = """
            {
              "providers": ["codex", "claudecode", "antigravity"],
              "hasAny": true,
              "checkedAt": 1770000500000,
              "quotas": {
                "codex": {
                  "status": "live",
                  "membership": {"tier": "plus", "label": "Plus", "premium": true},
                  "updatedAt": 1770000499000,
                  "creditsBalance": 12.5,
                  "groups": [
                    {
                      "id": "codex",
                      "label": "Codex",
                      "windows": [
                        {"id": "five", "label": "5h", "remainingPercent": 88.4, "resetsAt": "2026-12-26T23:00:00.000Z", "durationMinutes": 300}
                      ]
                    }
                  ]
                },
                "claudecode": {
                  "status": "cached",
                  "cacheReason": "rate_limited",
                  "membership": null,
                  "updatedAt": "2026-12-26T20:00:00.000Z",
                  "extraUsage": {"enabled": true, "used": 4.2, "limit": 20.0, "currency": "USD", "percent": 21.0, "remainingPercent": 79.0},
                  "groups": []
                },
                "antigravity": null
              }
            }
        """.trimIndent()
        val res = json.decodeFromString(DesktopAgentsQuotaResponse.serializer(), payload)
        assertTrue(res.hasAny)
        val codex = res.quotas["codex"]
        assertNotNull(codex)
        assertTrue(codex.isUsable)
        assertEquals("Plus", codex.membership)
        assertEquals("1770000499000", codex.updatedAt)
        assertEquals(88.4, codex.groups[0].windows[0].remainingPercent)
        val claude = res.quotas["claudecode"]
        assertNotNull(claude)
        assertEquals("rate_limited", claude.cacheReason)
        assertNull(claude.membership)
        assertEquals(4.2, claude.extraUsage?.used)
        assertNull(res.quotas["antigravity"])
    }

    @Test
    fun decodesSecurityLocksUsersAndApprovalInbox() {
        val lockJson = """
            [{"lock_key":"account:alice","lock_type":"account","username":"alice","ip":null,"reason":"too many failures","fail_count":5,"locked_until":"2026-12-26 22:00:00","retry_after_seconds":180}]
        """.trimIndent()
        val locks = json.decodeFromString(
            kotlinx.serialization.builtins.ListSerializer(AuthSecurityLockItem.serializer()),
            lockJson
        )
        assertEquals(1, locks.size)
        assertEquals("account:alice", locks[0].lock_key)
        assertEquals(180, locks[0].retry_after_seconds)

        val inboxJson = """
            {
              "canApprove": true,
              "items": [
                {"id":"ap1","chatSessionId":"s9","title":"清理缓存","tool":"exec","label":"运行命令","detail":"rm -rf tmp","code":"4821","createdAt":"2026-12-26T20:00:00.000Z","expiresAt":"2026-12-26T20:05:00.000Z","pushError":""}
              ]
            }
        """.trimIndent()
        val inbox = json.decodeFromString(ApprovalInboxResponse.serializer(), inboxJson)
        assertTrue(inbox.canApprove)
        assertEquals("4821", inbox.items[0].code)
    }

    @Test
    fun encodesPartialUpdatesWithoutNullFields() {
        val encoded = json.encodeToString(
            VoicePersonUpdateRequest.serializer(),
            VoicePersonUpdateRequest(name = null, canAsk = true)
        )
        assertFalse(encoded.contains("\"name\""))
        assertTrue(encoded.contains("\"canAsk\":true"))

        val secEncoded = json.encodeToString(
            AuthSecuritySettingsUpdateRequest.serializer(),
            AuthSecuritySettingsUpdateRequest(sessionMaxAgeHours = 720)
        )
        assertFalse(secEncoded.contains("\"enabled\""))
        assertTrue(secEncoded.contains("\"sessionMaxAgeHours\":720"))
    }

    @Test
    fun extractsDeviceRecordingEventAsAudioAttachment() {
        val events = json.parseToJsonElement(
            """[{"type":"recording","id":"0123456789abcdef"},{"type":"recording","id":"0123456789abcdef"},{"type":"recording","id":"invalid-id"}]"""
        ) as kotlinx.serialization.json.JsonArray
        val mapped = DragonClawHelpers.mapStoredMessages(
            items = listOf(
                SessionMessageItem(
                    id = "m_rec_1",
                    role = "user",
                    content = "录音 12月28日 21:38，11 秒",
                    events = events
                )
            ),
            baseUrl = "https://cs.fanxiaolong.uk"
        )
        assertEquals(1, mapped.size)
        val msg = mapped.first()
        assertEquals(1, msg.attachments.size)
        val att = msg.attachments.first()
        assertTrue(att.isAudio)
        assertFalse(att.isImage)
        assertFalse(att.isVideo)
        assertEquals("https://cs.fanxiaolong.uk/api/device-recordings/0123456789abcdef", att.url)
        assertEquals("录音 12月28日 21:38，11 秒", att.displayName)
    }

    @Test
    fun spokenQuestionKeepsItsTextAndPlaysItsSound() {
        fun map(events: String) = DragonClawHelpers.mapStoredMessages(
            items = listOf(
                SessionMessageItem(
                    id = "m_voice_1", role = "user", content = "今天天气怎么样",
                    events = json.parseToJsonElement(events) as kotlinx.serialization.json.JsonArray
                )
            ),
            baseUrl = "https://cs.fanxiaolong.uk"
        ).first()
        val msg = map("""[{"type":"speaker","name":"小王"},{"type":"recording","id":"0123456789abcdef","voice":true}]""")
        assertEquals("今天天气怎么样", msg.content)
        assertEquals("语音原声", msg.attachments.single().displayName)
        assertTrue(msg.attachments.single().isAudio)
        val shared = map("""[{"type":"recording","id":"0123456789abcdef","voice":true},{"type":"shared_author","author":"bob"}]""")
        assertTrue(shared.attachments.isEmpty())
    }

    @Test
    fun decodesUnifiedFishVoicesAndPreserves32HexVoiceId() {
        val fishId = "74c6aba5cbf94a15bbdc547ffce5cb38"
        assertEquals(fishId, com.example.newapp.shared.util.VoicePersonaCatalog.normalizeVoiceId(fishId.uppercase()))
        assertEquals("Kore", com.example.newapp.shared.util.VoicePersonaCatalog.normalizeVoiceId("kore"))

        val payload = """
            {
              "enabled": true,
              "allowed": true,
              "hasKey": true,
              "provider": "fish-audio",
              "defaultVoiceId": "$fishId",
              "selectedVoiceId": "11111111111111111111111111111111",
              "voices": [
                {"id": "$fishId", "name": "语彤", "nameEn": "Yutong", "gender": "女性", "accent": "大陆普通话", "source": "official", "isDefault": true},
                {"id": "11111111111111111111111111111111", "name": "温柔主播", "source": "favorite", "author": "alice", "sample": "https://cdn.fish.audio/demo.mp3"}
              ]
            }
        """.trimIndent()
        val status = json.decodeFromString(ReadAloudStatusResponse.serializer(), payload)
        assertTrue(status.enabled)
        assertEquals("11111111111111111111111111111111", status.selectedVoiceId)
        assertEquals(2, status.voices.size)
        assertTrue(status.voices[1].localizedLabel("zh").contains("收藏"))
    }

    @Test
    fun parsesRecordingIdAndTranscriptLinesForInteractiveSpeakerTagging() {
        val userMsg = ChatMessage(
            id = "u1",
            role = "user",
            content = "录音 12月30日 10:12，2 分 10 秒",
            attachments = listOf(
                ChatAttachment(
                    path = "/api/device-recordings/a1b2c3d4e5f60718",
                    name = "录音",
                    mimeType = "audio/mp4",
                    url = "https://cs.fanxiaolong.uk/api/device-recordings/a1b2c3d4e5f60718"
                )
            )
        )
        assertEquals("a1b2c3d4e5f60718", DragonClawHelpers.extractRecordingIdFromMessage(userMsg))
        assertNull(DragonClawHelpers.extractRecordingIdFromMessage(ChatMessage(id = "u2", role = "user", content = "你好")))

        val reply = """
            说话的人（按声纹辨认，可能认错）：Nicole、1 个不认识的人

            **总结**：Nicole 和说话人 1 讨论了免息政策。

            ### 要点
            - 免息政策降低心理门槛

            ### 完整文字
            **00:00 说话人 1** 他就是搞这个免息，让你感觉没花多少。

            **00:12 Nicole** 对，主要是引导大家买新车。

            **1:02:05 说话人 1** 后面我们再跟进下方案。

            **1:02:20** 这一段没有说话人标签。
        """.trimIndent()

        val parsed = DragonClawHelpers.parseRecordingTranscript(reply)
        assertNotNull(parsed)
        assertTrue(parsed.headerMarkdown.contains("### 要点"))
        assertFalse(parsed.headerMarkdown.contains("### 完整文字"))
        assertEquals(4, parsed.lines.size)

        val l0 = parsed.lines[0]
        assertEquals(0, l0.index)
        assertEquals("00:00", l0.timeLabel)
        assertEquals("说话人 1", l0.speaker)
        assertEquals(0.0, l0.startSeconds)
        assertEquals(12.0, l0.endSeconds)
        assertEquals(2, l0.speakerLineCount)
        assertTrue(l0.isUnknownSpeaker)

        val l1 = parsed.lines[1]
        assertEquals(1, l1.index)
        assertEquals("Nicole", l1.speaker)
        assertEquals(1, l1.speakerLineCount)
        assertFalse(l1.isUnknownSpeaker)

        val l2 = parsed.lines[2]
        assertEquals(2, l2.index)
        assertEquals("1:02:05", l2.timeLabel)
        assertEquals(3725.0, l2.startSeconds)
        assertEquals(3740.0, l2.endSeconds)
        assertEquals(2, l2.speakerLineCount)

        val l3 = parsed.lines[3]
        assertEquals("", l3.speaker)
        assertEquals(0, l3.speakerLineCount)
        assertFalse(l3.isUnknownSpeaker)

        assertNull(DragonClawHelpers.parseRecordingTranscript("普通回复，没有完整文字标题"))

        val vp = json.decodeFromString(
            VoicePrintItem.serializer(),
            """{"source":"device","sample":true,"sampleCount":4}"""
        )
        assertEquals(4, vp.sampleCount)
        val renameRes = json.decodeFromString(
            RenameRecordingSpeakerResponse.serializer(),
            """{"message":"已强化声纹","learned":true,"content":"### 完整文字\n**00:00 Nicole** hi"}"""
        )
        assertTrue(renameRes.learned)
        assertEquals("已强化声纹", renameRes.message)
        assertNotNull(renameRes.content)
    }

    @Test
    fun decodesDesktopDraftConflictAndEncodesDraftAction() {
        val conflictJson = """
            {
              "error": "Claude 输入框有未发送内容，请先在桌面处理",
              "code": "DESKTOP_DRAFT",
              "draft": {
                "text": "待确认的草稿内容",
                "movable": true,
                "readonly": false,
                "sessionId": "local_11111111-1111-4111-8111-111111111111",
                "title": "主线版",
                "provider": "claudecode"
              }
            }
        """.trimIndent()
        val parsed = json.decodeFromString(DesktopAgentSendResponse.serializer(), conflictJson)
        assertTrue(parsed.isDraftConflict)
        assertEquals("待确认的草稿内容", parsed.draft?.text)
        assertTrue(parsed.draft?.movable == true)
        assertEquals("claudecode", parsed.draft?.provider)

        val encoded = json.encodeToString(
            DesktopAgentSendRequest.serializer(),
            DesktopAgentSendRequest(text = "你好", requestId = "r1", draftAction = "aside")
        )
        assertTrue(encoded.contains("\"draftAction\":\"aside\""))
    }
}
