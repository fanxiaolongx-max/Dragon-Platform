package com.example.newapp.shared

import com.example.newapp.shared.model.*
import com.example.newapp.shared.util.DragonClawHelpers
import com.example.newapp.shared.util.QrCode
import com.example.newapp.shared.util.QuotaTrend
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PlatformSettingsTest {
    private val json = DragonClawHelpers.lenientJson

    private fun repeated(text: String, length: Int): String =
        text.repeat((length + text.length - 1) / text.length).take(length)

    private fun fingerprint(text: String): Pair<Int, Int> {
        val code = QrCode.encode(text)
        var hash = 0x811c9dc5.toInt()
        for (y in 0 until code.size) for (x in 0 until code.size) {
            hash = (hash xor (if (code.isDark(x, y)) 1 else 0)) * 0x01000193
        }
        return code.size to hash
    }

    /** Reference values come from the web app's js/shared/qr-code.js, which phones already scan. */
    @Test
    fun qrCodesMatchTheWebApp() {
        assertEquals(21 to 1865643371, fingerprint("dc1.a"))
        assertEquals(37 to -913213879, fingerprint("http://192.168.4.1/#pair=dcp1.eyJ1IjoiaHR0cHM6Ly9leGFtcGxlLmNvbSJ9.abcdef0123456789"))
        assertEquals(53 to -2131978655, fingerprint(repeated("https://example.com/pair?code=Zx9-", 160)))
        assertEquals(41 to -895757969, fingerprint(repeated("配对码 pair 9Q", 60)))
        assertEquals(101 to -540478597, fingerprint(repeated("A1b2C3d4", 700)))
        assertEquals(145 to 831256216, fingerprint(repeated("A1b2C3d4", 1500)))
        assertNull(QrCode.encodeOrNull(""))
        assertNull(QrCode.encodeOrNull(repeated("x", 5000)))
        val code = QrCode.encode("dc1.a")
        assertTrue(code.isDark(0, 0) && code.isDark(20, 0) && code.isDark(0, 20))
        assertFalse(code.isDark(-1, 0) || code.isDark(21, 0))
    }

    @Test
    fun quotaLineBreaksOnResetReboundAndLongGaps() {
        val hour = 3_600_000L
        val start = 1_766_188_800_000L
        fun point(at: Int, remaining: Double, reset: String) = QuotaHistoryPoint(start + at * hour, remaining, reset)
        val first = "2025-12-20T05:00:00.000Z"
        val second = "2025-12-20T10:00:00.000Z"
        val series = QuotaHistorySeries(
            groupId = "codex", windowId = "5h", durationMinutes = 300,
            points = listOf(
                point(0, 100.0, first), point(1, 80.0, first), point(2, 79.8, "2025-12-20T05:01:00.000Z"), point(3, 40.0, first),
                point(6, 98.0, second), point(7, 60.0, second),
                point(14, 55.0, second), point(15, 70.0, second), point(16, 180.0, second)
            )
        )
        val segments = QuotaTrend.segments(series, start, start + 24 * hour, 60_000L)
        assertEquals(listOf(4, 2, 1, 1), segments.map { it.points.size })
        val curve = segments[0].curves[0]
        assertEquals(1.0 / 24, curve.end.x, 1e-9)
        assertEquals(0.2, curve.end.y, 1e-9)
        assertEquals(1.0 / 24 / 6, curve.c1x, 1e-9)
        // Nearly flat stretch: the curve must not overshoot either sample.
        val flat = segments[0].curves[1]
        assertTrue(flat.c1y in curve.end.y..flat.end.y && flat.c2y in curve.end.y..flat.end.y)
        assertEquals(60.0, QuotaTrend.nearest(segments, 7.2 / 24)?.remaining)
        assertEquals(start + 16 * hour, QuotaTrend.latest(series)?.at)
        assertTrue(QuotaTrend.segments(series, start, start, 60_000L).isEmpty())
        assertNull(QuotaTrend.nearest(emptyList(), 0.5))
        assertEquals(36 * hour, QuotaTrend.maxGap(QuotaHistorySeries(windowId = "weekly"), 60_000L))
        val unnamed = QuotaHistorySeries(windowId = "x", points = listOf(point(0, 50.0, "2025-12-26T00:00:00Z")))
        assertEquals(36 * hour, QuotaTrend.maxGap(unnamed, 60_000L))
        assertEquals("5 小时", QuotaTrend.label("codex", series, "zh"))
        assertEquals("Claude / GPT · This week", QuotaTrend.label("antigravity", QuotaHistorySeries(groupId = "third-party", windowId = "weekly"), "en"))
        assertEquals("本周 · Opus", QuotaTrend.label("claudecode", QuotaHistorySeries(windowId = "weekly-opus", windowLabel = "Opus"), "zh"))
    }

    @Test
    fun parsesServerTimes() {
        assertEquals(0L, QuotaTrend.parseIsoMillis("1970-01-01T00:00:00Z"))
        assertEquals(1_766_188_800_000L, QuotaTrend.parseIsoMillis("2025-12-20T00:00:00.000Z"))
        assertEquals(1_709_166_645_120L, QuotaTrend.parseIsoMillis("2024-02-29T08:30:45.12+08:00"))
        assertEquals(1_709_166_600_000L, QuotaTrend.parseIsoMillis("2024-02-29T00:30"))
        assertNull(QuotaTrend.parseIsoMillis("tomorrow"))
        assertNull(QuotaTrend.parseIsoMillis(null))
    }

    @Test
    fun decodesAiSettingsAndTestResults() {
        val settings = json.decodeFromString(
            AiSettingsOverview.serializer(),
            """{"provider":"openai","model":"a1","activeProfileId":"p1","autoSwitchEnabled":true,"profiles":[
                {"id":"p1","name":"Main","category":"chat","isActive":true,"provider":"openai","authMode":"bearer","apiBaseUrl":"https://api.example.com/v1","model":"a1","models":["a1","a2"],"disabledModels":["a2"],"temperature":0.3,"hasApiKey":true,"keyLooksValid":true,"maskedApiKey":"sk-a****9999","verifySsl":true},
                {"id":"p2","name":"Local","category":"chat","isActive":false,"authMode":"none","apiBaseUrl":"http://127.0.0.1:11434","model":"q","models":["q"],"hasApiKey":false,"locked":true,"shared":true},
                {"id":"p3","name":"Draw","category":"image","isActive":false,"apiBaseUrl":null,"model":"img","models":["img"],"hasApiKey":false}
            ]}"""
        )
        val main = assertNotNull(settings.profile("p1"))
        assertEquals("api.example.com", main.host)
        assertTrue(main.isDefault("a1") && main.isEnabled("a1") && !main.isEnabled("a2") && main.keyReady && main.isChat)
        assertTrue(settings.profiles[1].keyReady, "no key is needed")
        assertEquals("127.0.0.1:11434", settings.profiles[1].host)
        assertFalse(settings.profiles[2].isChat || settings.profiles[2].keyReady)
        assertEquals("", settings.profiles[2].host)

        val failed = json.decodeFromString(
            AiConnectionTestResult.serializer(),
            """{"success":false,"error":"上游返回 HTTP 401","details":{"httpStatus":401,"durationMs":120,"hint":"请核对密钥"}}"""
        )
        assertEquals("请核对密钥", failed.hint)
        assertEquals("""{"disabledModels":["a2"]}""", json.encodeToString(AiProfilePatch.serializer(), AiProfilePatch(disabledModels = listOf("a2"))))
    }

    @Test
    fun decodesVaultToolsAndChannels() {
        val logins = json.decodeFromString(
            VaultLoginsResponse.serializer(),
            """{"entries":[{"id":"v1","origin":"https://a.example","host":"a.example","username":"me","label":"","autoFill":true,"autoSubmit":false,"createdAt":1,"updatedAt":2,"lastUsedAt":null,"useCount":0}],"neverSave":["https://b.example"]}"""
        )
        assertNull(logins.entries[0].lastUsedAt)
        assertEquals("""{"label":"x"}""", json.encodeToString(VaultLoginRequest.serializer(), VaultLoginRequest(label = "x")), "fields left out stay unchanged on the server")
        assertEquals("v", json.decodeFromString(VaultRevealResponse.serializer(), """{"value":"v"}""").plainText)

        val catalog = json.decodeFromString(
            AgentToolCatalog.serializer(),
            """{"manage":true,"mcp":true,"groups":[{"id":"always","label":"工作区","mode":"always","enabled":true,"tools":[{"name":"read_file","enabled":false,"summary":"读","kind":"read","kindLabel":"只读","tokens":10,"calls":3,"failures":0,"lastUsedAt":"2026-01-01"}]}]}"""
        )
        assertFalse(catalog.groups[0].tools[0].enabled)
        val skill = json.decodeFromString(ManagedSkillsResponse.serializer(), """{"items":[{"id":"debug","name":"排查","nameEn":"Debug","hidden":true,"builtIn":true,"icon":null}]}""").items[0]
        assertEquals(listOf("排查", "Debug"), listOf(skill.title("zh"), skill.title("en")))
        assertTrue(skill.hidden)

        val status = json.decodeFromString(
            ChannelStatusItem.serializer(),
            """{"channel":"weixin","enabled":true,"configured":true,"connected":false,"runtime":{"state":"failed","failureReason":"token 已失效"},"startedAt":null,"lastPollAt":null,"lastError":{"code":"X","message":"旧错误","at":"2026-01-01T00:00:00.000Z"},"summary":null}"""
        )
        assertEquals("token 已失效", status.problem)
        assertEquals("", status.copy(connected = true).problem)
        assertEquals("旧错误", status.copy(runtime = ChannelRuntimeInfo("starting")).problem)
        assertEquals("", status.copy(enabled = false, runtime = ChannelRuntimeInfo()).problem)

        val push = json.decodeFromString(
            ApprovalPushOverview.serializer(),
            """{"settings":{"enabled":true,"channel":"weixin","targets":[{"kind":"user","id":"u1","name":"我"}],"delaySec":60},"channels":[{"channel":"weixin","label":"微信","ok":true,"reason":"","canReply":true,"groups":false}],"delays":[0,30],"lastPush":null,"canConfigure":true}"""
        )
        assertEquals("user:u1", push.settings.targets[0].key)
        assertEquals("""{"enabled":false,"channel":"weixin","targets":[{"kind":"user","id":"u1","name":"我"}],"delaySec":60}""", json.encodeToString(ApprovalPushSettings.serializer(), push.settings.copy(enabled = false)))
    }

    @Test
    fun recordingsCarryTheirSummary() {
        val row = json.decodeFromString(
            DeviceRecordingsResponse.serializer(),
            """{"recordings":[{"id":"r1","sessionId":"s1","title":"晨会","startedAt":1,"origin":"","summary":"说了进度","points":["发版"],"todos":[],"speakers":[]}]}"""
        ).recordings[0]
        assertEquals("说了进度", row.summary)
        assertEquals(listOf("发版"), row.points)
    }

    @Test
    fun siteAddressesTypedOnAPhoneGetHttps() {
        assertEquals("https://example.com/login", DragonClawHelpers.normalizeSiteUrl(" example.com/login "))
        assertEquals("http://10.0.0.2:8080", DragonClawHelpers.normalizeSiteUrl("http://10.0.0.2:8080"))
        assertEquals("", DragonClawHelpers.normalizeSiteUrl(" "))
    }
}
