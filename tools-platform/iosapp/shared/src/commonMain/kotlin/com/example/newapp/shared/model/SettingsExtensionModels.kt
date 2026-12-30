package com.example.newapp.shared.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonTransformingSerializer

// --- Hardware Devices & Pairing (/api/device-keys) ---

@Serializable
data class DeviceKeyItem(
    val id: String = "",
    val name: String = "",
    val kind: String = "",
    val hint: String = "",
    val createdAt: Long? = null,
    val lastUsedAt: Long? = null,
    val revoked: Boolean = false,
    val disabled: Boolean = false
) {
    val isGlasses: Boolean get() = kind == "glasses"
}

@Serializable
data class DeviceKeysResponse(
    val devices: List<DeviceKeyItem> = emptyList()
)

@Serializable
data class DevicePairingStartRequest(
    val name: String,
    val kind: String = "passport"
)

@Serializable
data class DevicePairingStartResponse(
    val code: String = "",
    val expiresAt: Long = 0L
)

@Serializable
data class DevicePairingStatusResponse(
    val state: String = "none",
    val expiresAt: Long? = null,
    val device: DeviceKeyItem? = null
)

@Serializable
data class DevicePairingCancelResponse(
    val cancelled: Boolean = false
)

@Serializable
data class DeviceDisabledRequest(
    val disabled: Boolean
)

@Serializable
data class DeviceDisabledResponse(
    val disabled: Boolean = false,
    val changed: Boolean = false
)

@Serializable
data class DeviceTestAlertResponse(
    val id: String = ""
)

@Serializable
data class DeviceRevokeResponse(
    val revoked: Boolean = false
)

// --- Voiceprints & Device Recordings (/api/voice-people & /api/device-recordings) ---

@Serializable
data class VoicePrintItem(
    val source: String = "",
    val sample: Boolean = false,
    val sampleCount: Int = 1
)

@Serializable
data class VoicePersonItem(
    val id: String = "",
    val name: String = "",
    val canAsk: Boolean = false,
    val named: Boolean = true,
    val prints: List<VoicePrintItem> = emptyList()
)

@Serializable
data class VoicePeopleOverviewResponse(
    val available: Boolean = false,
    val people: List<VoicePersonItem> = emptyList()
)

@Serializable
data class VoicePersonUpdateRequest(
    val name: String? = null,
    val canAsk: Boolean? = null
)

@Serializable
data class RecordingSpeakerItem(
    val name: String = "",
    val unknown: Boolean = false,
    val seconds: Double = 0.0,
    val count: Int = 0,
    val at: Double = 0.0,
    val end: Double = 0.0
)

@Serializable
data class DeviceRecordingItem(
    val id: String = "",
    val sessionId: String = "",
    val title: String = "",
    val startedAt: Long = 0L,
    val origin: String = "",
    val summary: String = "",
    val points: List<String> = emptyList(),
    val todos: List<String> = emptyList(),
    val speakers: List<RecordingSpeakerItem> = emptyList()
)

@Serializable
data class DeviceRecordingsResponse(
    val recordings: List<DeviceRecordingItem> = emptyList()
)

@Serializable
data class RenameRecordingSpeakerRequest(
    val from: String,
    val to: String,
    val index: Int? = null,
    val learn: Boolean = false,
    val canAsk: Boolean = false
)

@Serializable
data class RenameRecordingSpeakerResponse(
    val message: String? = null,
    val renamed: Int? = null,
    val content: String? = null,
    val learned: Boolean = false
)

data class RecordingTranscriptLine(
    val index: Int,
    val timeLabel: String,
    val speaker: String,
    val text: String,
    val startSeconds: Double,
    val endSeconds: Double,
    val speakerLineCount: Int
) {
    val isUnknownSpeaker: Boolean
        get() = speaker.isNotBlank() && UNKNOWN_SPEAKER_REGEX.matches(speaker)

    companion object {
        private val UNKNOWN_SPEAKER_REGEX = Regex("^(?:说话人|陌生人) \\d+$")
    }
}

data class ParsedRecordingReply(
    val headerMarkdown: String,
    val lines: List<RecordingTranscriptLine>
)

// --- Desktop Agent Quotas & Settings (/api/desktop-agents/quota & /settings) ---

@Serializable
data class DesktopQuotaWindow(
    val id: String = "",
    val label: String = "",
    val remainingPercent: Double? = null,
    val resetsAt: String? = null,
    val durationMinutes: Int? = null
) {
    /** The server only words its labels in Chinese. */
    fun title(language: String): String = when (id) {
        "5h", "five" -> if (language == "en") "5 hours" else "5 小时"
        "weekly", "week", "7d" -> if (language == "en") "This week" else "本周"
        else -> label.ifBlank { id }
    }
}

@Serializable
data class DesktopQuotaGroup(
    val id: String = "",
    val label: String = "",
    val windows: List<DesktopQuotaWindow> = emptyList()
)

@Serializable
data class DesktopExtraUsage(
    val enabled: Boolean = false,
    val used: Double? = null,
    val limit: Double? = null,
    val currency: String = "USD",
    val percent: Double? = null,
    val remainingPercent: Double? = null
)

/** The server sends a plan as {tier, label, premium}; only its name is shown. */
internal object QuotaMembershipSerializer : JsonTransformingSerializer<String>(String.serializer()) {
    override fun transformDeserialize(element: JsonElement): JsonElement =
        if (element is JsonObject) element["label"]?.takeIf { it !is JsonNull } ?: JsonPrimitive("") else element
}

@Serializable
data class DesktopProviderQuota(
    val status: String = "unavailable",
    val cacheReason: String? = null,
    @Serializable(with = QuotaMembershipSerializer::class)
    val membership: String? = null,
    val updatedAt: String? = null,
    val creditsBalance: Double? = null,
    val groups: List<DesktopQuotaGroup> = emptyList(),
    val extraUsage: DesktopExtraUsage? = null
) {
    val isUsable: Boolean get() = status == "live" || status == "cached"
}

@Serializable
data class DesktopAgentsQuotaResponse(
    val providers: List<String> = emptyList(),
    val quotas: Map<String, DesktopProviderQuota?> = emptyMap(),
    val hasAny: Boolean = false,
    val checkedAt: Long = 0L
)

@Serializable
data class DesktopAgentProvidersConfig(
    val codex: Boolean = true,
    val claudecode: Boolean = true,
    val antigravity: Boolean = true,
    val workbuddy: Boolean = true
)

@Serializable
data class DesktopAgentSettingsData(
    val enabled: Boolean = false,
    val owner: String = "",
    val autoSync: Boolean = true,
    val syncSeconds: Int = 20,
    val recentLimit: Int = 60,
    val providers: DesktopAgentProvidersConfig = DesktopAgentProvidersConfig(),
    val allowSend: Boolean = true,
    val claudeAutomation: Boolean = false
)

@Serializable
data class DesktopAgentSettingsResponse(
    val owned: Boolean = false,
    val settings: DesktopAgentSettingsData? = null,
    val reason: String = ""
)

@Serializable
data class DesktopAgentSettingsUpdateRequest(
    val enabled: Boolean? = null,
    val autoSync: Boolean? = null,
    val syncSeconds: Int? = null,
    val recentLimit: Int? = null,
    val allowSend: Boolean? = null,
    val claudeAutomation: Boolean? = null,
    val providers: DesktopAgentProvidersConfig? = null
)

@Serializable
data class DesktopAgentSettingsSaveResponse(
    val settings: DesktopAgentSettingsData = DesktopAgentSettingsData()
)

// --- Account & Login Security (/api/auth/*) ---

@Serializable
data class ChangeOwnPasswordRequest(
    val currentPassword: String,
    val newPassword: String
)

@Serializable
data class AuthSecuritySettings(
    val enabled: Boolean = true,
    val sessionMaxAgeHours: Int = 168,
    val alertOnLock: Boolean = true
)

@Serializable
data class AuthSecuritySettingsUpdateRequest(
    val enabled: Boolean? = null,
    val sessionMaxAgeHours: Int? = null,
    val alertOnLock: Boolean? = null
)

@Serializable
data class AuthSecurityLockItem(
    val lock_key: String = "",
    val lock_type: String = "",
    val username: String? = null,
    val ip: String? = null,
    val reason: String? = null,
    val fail_count: Int = 0,
    val locked_until: String = "",
    val retry_after_seconds: Int = 0
)

@Serializable
data class AuthUserSummary(
    val username: String = "",
    val role: String = "user",
    val isSuper: Boolean = false,
    val tenantId: String = "",
    val ownTenantId: String = "",
    val bound: Boolean = false,
    val teamName: String = "",
    val displayName: String = "",
    val createdAt: String = ""
)

@Serializable
data class CreateAuthUserRequest(
    val username: String,
    val password: String,
    val displayName: String? = null
)

@Serializable
data class ResetAuthUserPasswordRequest(
    val password: String
)

@Serializable
data class SimpleSuccessResponse(
    val success: Boolean = true,
    val message: String? = null,
    val error: String? = null
)

// --- Global Approval Inbox (/api/agent-workspace/inbox) ---

@Serializable
data class ApprovalInboxItem(
    val id: String = "",
    val chatSessionId: String = "",
    val title: String = "",
    val tool: String = "",
    val label: String = "",
    val detail: String = "",
    val code: String = "",
    val createdAt: String = "",
    val expiresAt: String = "",
    val pushError: String = ""
)

@Serializable
data class ApprovalInboxResponse(
    val items: List<ApprovalInboxItem> = emptyList(),
    val canApprove: Boolean = false
)

// --- Unified Fish Audio Read-Aloud Voices & Device Favorite Voices ---

@Serializable
data class FishReadAloudVoice(
    val id: String = "",
    val name: String = "",
    val nameEn: String = "",
    val title: String = "",
    val gender: String = "",
    val age: String = "",
    val accent: String = "",
    val source: String = "official",
    val author: String = "",
    val sample: String = "",
    val isDefault: Boolean = false
) {
    fun localizedName(language: String): String =
        if (language == "en") nameEn.ifBlank { name } else name.ifBlank { nameEn }

    fun localizedLabel(language: String): String {
        val base = localizedName(language)
        val tag = when (source) {
            "own" -> if (language == "en") " · Mine" else " · 自建"
            "favorite" -> if (language == "en") " · Saved" else " · 收藏"
            else -> {
                val hint = listOf(gender, accent).filter { it.isNotBlank() }.joinToString(" ")
                if (hint.isNotBlank() && language != "en") " · $hint" else ""
            }
        }
        return "$base$tag"
    }
}

@Serializable
data class ReadAloudStatusResponse(
    val enabled: Boolean = false,
    val allowed: Boolean = false,
    val hasKey: Boolean = false,
    val provider: String = "fish-audio",
    val voices: List<FishReadAloudVoice> = emptyList(),
    val defaultVoiceId: String = "",
    val selectedVoiceId: String = ""
)

@Serializable
data class SaveReadAloudVoiceRequest(
    val voiceId: String
)

@Serializable
data class DeviceFavoriteVoiceItem(
    val id: String = "",
    val name: String = "",
    val title: String = "",
    val author: String = "",
    val sample: String = ""
)

@Serializable
data class DeviceOwnVoiceItem(
    val id: String = "",
    val name: String = ""
)

@Serializable
data class DeviceVoicesListResponse(
    val voices: List<DeviceFavoriteVoiceItem> = emptyList(),
    val own: List<DeviceOwnVoiceItem> = emptyList(),
    val max: Int = 4
)

@Serializable
data class AddDeviceFavoriteVoiceRequest(
    val link: String
)

