package com.example.newapp.shared.model

import kotlinx.serialization.Serializable

/** Body for calls that need none. */
@Serializable
class EmptyBody

/** For calls whose answer the app does not use. */
@Serializable
class OkResponse

// --- AI Models & Providers (/api/ai-settings) ---

@Serializable
data class AiProfileItem(
    val id: String = "",
    val name: String = "",
    val category: String = "chat",
    val shared: Boolean = false,
    /** Public model given by the super admin: a team can use it but not edit it. */
    val locked: Boolean = false,
    val isActive: Boolean = false,
    val provider: String = "",
    val authMode: String = "",
    val apiBaseUrl: String = "",
    val model: String = "",
    val models: List<String> = emptyList(),
    val disabledModels: List<String> = emptyList(),
    val hasApiKey: Boolean = false,
    val keyLooksValid: Boolean = false,
    val maskedApiKey: String = ""
) {
    val isChat: Boolean get() = category != "image" && category != "video"
    val needsKey: Boolean get() = authMode != "none"
    val keyReady: Boolean get() = !needsKey || (hasApiKey && keyLooksValid)

    /** Address without scheme and path, e.g. "api.openai.com". */
    val host: String
        get() = apiBaseUrl.substringAfter("://").substringBefore('/').substringAfterLast('@')

    fun isEnabled(modelName: String): Boolean = modelName !in disabledModels

    /** The model new conversations use. It cannot be turned off. */
    fun isDefault(modelName: String): Boolean = isActive && modelName == model
}

@Serializable
data class AiSettingsOverview(
    val activeProfileId: String = "",
    val activeImageProfileId: String = "",
    val activeVideoProfileId: String = "",
    val autoSwitchEnabled: Boolean = false,
    val profiles: List<AiProfileItem> = emptyList()
) {
    fun profile(id: String): AiProfileItem? = profiles.firstOrNull { it.id == id }
}

@Serializable
data class AiProfilePatch(
    val model: String? = null,
    val disabledModels: List<String>? = null,
    val apiKey: String? = null,
    val autoSwitchEnabled: Boolean? = null
)

@Serializable
data class AiConnectionTestRequest(
    val model: String,
    val category: String
)

@Serializable
data class AiConnectionTestDetails(
    val hint: String = "",
    val durationMs: Long = 0L
)

@Serializable
data class AiConnectionTestResult(
    val success: Boolean = false,
    val model: String = "",
    val durationMs: Long = 0L,
    val reply: String = "",
    val error: String = "",
    val details: AiConnectionTestDetails? = null
) {
    val hint: String get() = details?.hint.orEmpty()
}

// --- Vault (/api/vault) ---

@Serializable
data class VaultLoginItem(
    val id: String = "",
    val origin: String = "",
    val host: String = "",
    val username: String = "",
    val label: String = "",
    val autoFill: Boolean = false,
    val autoSubmit: Boolean = false,
    val updatedAt: Long? = null,
    val lastUsedAt: Long? = null,
    val useCount: Int = 0
)

@Serializable
data class VaultLoginsResponse(
    val entries: List<VaultLoginItem> = emptyList(),
    val neverSave: List<String> = emptyList()
)

@Serializable
data class VaultLoginRequest(
    val url: String? = null,
    val username: String? = null,
    /** Null or empty keeps the saved password when editing. */
    val password: String? = null,
    val label: String? = null,
    val autoFill: Boolean? = null,
    val autoSubmit: Boolean? = null
)

@Serializable
data class VaultSecretItem(
    val id: String = "",
    val name: String = "",
    val category: String = "api_key",
    val label: String = "",
    val updatedAt: Long? = null,
    val lastUsedAt: Long? = null,
    val useCount: Int = 0
)

@Serializable
data class VaultSecretsResponse(
    val secrets: List<VaultSecretItem> = emptyList()
)

@Serializable
data class VaultSecretRequest(
    val name: String? = null,
    val value: String? = null,
    val category: String? = null,
    val label: String? = null
)

data class VaultOverview(
    val logins: List<VaultLoginItem> = emptyList(),
    val secrets: List<VaultSecretItem> = emptyList(),
    val neverSave: List<String> = emptyList()
)

@Serializable
data class VaultRevealRequest(val accountPassword: String)

@Serializable
data class VaultRevealResponse(
    val password: String = "",
    val value: String = ""
) {
    val plainText: String get() = password.ifEmpty { value }
}

@Serializable
data class VaultNeverSaveRequest(val origin: String, val never: Boolean)

// --- Agent tools, Skills & MCP (/api/agent-mcp, /api/agent-skills) ---

@Serializable
data class AgentToolItem(
    val name: String = "",
    val enabled: Boolean = true,
    val summary: String = "",
    val kind: String = "",
    val kindLabel: String = "",
    val calls: Int = 0,
    val failures: Int = 0
)

@Serializable
data class AgentToolGroup(
    val id: String = "",
    val label: String = "",
    val mode: String = "",
    val note: String = "",
    val enabled: Boolean = true,
    val tools: List<AgentToolItem> = emptyList()
)

@Serializable
data class AgentToolCatalog(
    val groups: List<AgentToolGroup> = emptyList(),
    /** True for the super admin, the only one who can change what teams may use. */
    val manage: Boolean = false
)

@Serializable
data class AgentToolAccessRequest(
    val scope: String,
    val id: String,
    val enabled: Boolean
)

@Serializable
data class McpToolItem(val name: String = "")

@Serializable
data class McpServerItem(
    val id: String = "",
    val name: String = "",
    val enabled: Boolean = false,
    val trusted: Boolean = false,
    val transport: String = "",
    val status: String = "idle",
    val error: String = "",
    val tools: List<McpToolItem> = emptyList()
)

@Serializable
data class McpServersResponse(
    val servers: List<McpServerItem> = emptyList(),
    val manage: Boolean = false
)

@Serializable
data class McpServerResponse(val server: McpServerItem = McpServerItem())

@Serializable
data class EnabledRequest(val enabled: Boolean)

@Serializable
data class ManagedSkillItem(
    val id: String = "",
    val name: String = "",
    val nameEn: String = "",
    val description: String = "",
    val descriptionEn: String = "",
    val icon: String = "",
    val builtIn: Boolean = false,
    val shared: Boolean = false,
    val hidden: Boolean = false
) {
    fun title(language: String): String =
        (if (language == "en") nameEn.ifBlank { name } else name.ifBlank { nameEn }).ifBlank { id }

    fun summary(language: String): String =
        if (language == "en") descriptionEn.ifBlank { description } else description.ifBlank { descriptionEn }
}

@Serializable
data class ManagedSkillsResponse(val items: List<ManagedSkillItem> = emptyList())

@Serializable
data class SkillEnabledResponse(val id: String = "", val enabled: Boolean = true)

// --- Channels (/api/channels) & approval push (/api/agent-workspace/inbox) ---

@Serializable
data class ChannelRuntimeInfo(
    val state: String = "idle",
    val failureReason: String = ""
)

@Serializable
data class ChannelErrorInfo(
    val message: String = "",
    val at: String = ""
)

@Serializable
data class ChannelTargetsSummary(
    val users: Int = 0,
    val groups: Int = 0,
    val pushableUsers: Int = 0,
    val pushableGroups: Int = 0
)

@Serializable
data class ChannelSdkInfo(
    val available: Boolean = true,
    val hint: String = ""
)

@Serializable
data class ChannelStatusItem(
    val channel: String = "",
    val enabled: Boolean = false,
    val configured: Boolean = false,
    val connected: Boolean = false,
    val stale: Boolean = false,
    val runtime: ChannelRuntimeInfo = ChannelRuntimeInfo(),
    val lastPollAt: String = "",
    val lastError: ChannelErrorInfo? = null,
    val startedAt: String = "",
    val summary: ChannelTargetsSummary? = null,
    val sdk: ChannelSdkInfo? = null,
    val disabledByIntranet: Boolean = false,
    val disabledHint: String = ""
) {
    /** What went wrong, only while it is still a problem. */
    val problem: String
        get() = when {
            disabledByIntranet -> disabledHint
            connected -> ""
            runtime.failureReason.isNotBlank() -> runtime.failureReason
            sdk?.available == false && sdk.hint.isNotBlank() -> sdk.hint
            enabled -> lastError?.message.orEmpty()
            else -> ""
        }
}

@Serializable
data class ChannelTestStep(
    val label: String = "",
    val ok: Boolean = false,
    val detail: String = ""
)

@Serializable
data class ChannelTestResponse(
    val ok: Boolean = false,
    val steps: List<ChannelTestStep> = emptyList()
)

@Serializable
data class ChannelTargetItem(
    val kind: String = "user",
    val id: String = "",
    val name: String = "",
    val canPush: Boolean = false
) {
    val key: String get() = "$kind:$id"
}

@Serializable
data class ChannelTargetsResponse(val items: List<ChannelTargetItem> = emptyList())

@Serializable
data class ApprovalPushTarget(
    val kind: String = "user",
    val id: String = "",
    val name: String = ""
) {
    val key: String get() = "$kind:$id"
}

@Serializable
data class ApprovalPushSettings(
    val enabled: Boolean = false,
    val channel: String = "welink",
    val targets: List<ApprovalPushTarget> = emptyList(),
    val delaySec: Int = 60
)

@Serializable
data class ApprovalPushChannel(
    val channel: String = "",
    val label: String = "",
    val ok: Boolean = false,
    val reason: String = "",
    val canReply: Boolean = false,
    val groups: Boolean = false
) {
    /** The server names the channels in Chinese only. */
    fun title(language: String): String = when {
        language != "en" -> label.ifBlank { channel }
        channel == "weixin" -> "WeChat assistant"
        channel == "welink" -> "WeLink assistant"
        channel == "welink-cli" -> "My WeLink"
        else -> label.ifBlank { channel }
    }
}

@Serializable
data class ApprovalLastPush(
    val ok: Boolean = false,
    val at: String = "",
    val error: String = ""
)

@Serializable
data class ApprovalPushOverview(
    val settings: ApprovalPushSettings = ApprovalPushSettings(),
    val channels: List<ApprovalPushChannel> = emptyList(),
    val delays: List<Int> = listOf(0, 30, 60, 120, 300),
    val lastPush: ApprovalLastPush? = null,
    val canConfigure: Boolean = false
)

@Serializable
data class ApprovalPushSaveResponse(val settings: ApprovalPushSettings = ApprovalPushSettings())

@Serializable
data class ApprovalPushTestResult(
    val ok: Boolean = false,
    val name: String = "",
    val id: String = "",
    val error: String = ""
)

@Serializable
data class ApprovalPushTestResponse(
    val sent: Int = 0,
    val results: List<ApprovalPushTestResult> = emptyList()
)

// --- Speaker check (/api/device-recordings/:id/speaker) ---

@Serializable
data class SpeakerCheckResponse(
    val can: Boolean = false,
    val message: String = ""
)

// --- Desktop agent quota history (/api/desktop-agents/quota/history) ---

@Serializable
data class QuotaHistoryPoint(
    val at: Long = 0L,
    val remaining: Double = 0.0,
    val resetsAt: String = ""
)

@Serializable
data class QuotaHistorySeries(
    val groupId: String = "",
    val groupLabel: String = "",
    val windowId: String = "",
    val windowLabel: String = "",
    val durationMinutes: Int? = null,
    val points: List<QuotaHistoryPoint> = emptyList()
) {
    val key: String get() = "$groupId:$windowId"
}

@Serializable
data class QuotaHistoryResponse(
    val provider: String = "",
    val from: Long = 0L,
    val to: Long = 0L,
    val step: Long = 60_000L,
    val firstSampleAt: Long? = null,
    val series: List<QuotaHistorySeries> = emptyList()
)
