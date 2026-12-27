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
}
