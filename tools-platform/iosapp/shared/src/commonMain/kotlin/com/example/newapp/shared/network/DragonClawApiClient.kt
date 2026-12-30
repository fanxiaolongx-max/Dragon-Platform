package com.example.newapp.shared.network

import kotlinx.serialization.SerializationException
import io.ktor.serialization.ContentConvertException
import com.example.newapp.shared.SettingsManager
import com.example.newapp.shared.model.*
import com.example.newapp.shared.util.DragonClawHelpers
import com.example.newapp.shared.util.NdjsonStreamParser
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.plugins.HttpResponseValidator
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.plugins.logging.LogLevel
import io.ktor.client.plugins.logging.Logger
import io.ktor.client.plugins.logging.Logging
import io.ktor.client.plugins.logging.SIMPLE
import io.ktor.client.plugins.timeout
import io.ktor.client.request.delete
import io.ktor.client.request.forms.formData
import io.ktor.client.request.forms.submitFormWithBinaryData
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.put
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import io.ktor.serialization.kotlinx.json.json
import io.ktor.util.AttributeKey

class ApiHttpException(val statusCode: Int, override val message: String) : Exception(message)

/** Process-wide switches set by the host app before the first client is created. */
object DragonClawNetworkConfig {
    /** Debug builds only. Even when on, credentials are redacted from the log output. */
    var verboseLogging: Boolean = false
}

/** The server answers with the model provider's own status here, so a 401 does not mean the session ended. */
private val ForwardedStatus = AttributeKey<Boolean>("ForwardedStatus")

/** Unified Ktor client for DragonClaw Auth, AI Chat NDJSON Streaming, Tool Hub & External Metrics. */
class DragonClawApiClient(
    private val settings: SettingsManager = SettingsManager()
) {
    val client = createPlatformHttpClient {
        install(ContentNegotiation) {
            json(DragonClawHelpers.lenientJson)
        }
        install(HttpTimeout) {
            requestTimeoutMillis = 45_000L
            connectTimeoutMillis = 15_000L
            socketTimeoutMillis = 45_000L
        }
        install(Logging) {
            logger = Logger.SIMPLE
            level = if (DragonClawNetworkConfig.verboseLogging) LogLevel.INFO else LogLevel.NONE
            sanitizeHeader { name ->
                name.equals(HttpHeaders.Authorization, ignoreCase = true) ||
                    name.equals(HttpHeaders.Cookie, ignoreCase = true) ||
                    name.equals(HttpHeaders.SetCookie, ignoreCase = true)
            }
        }
        HttpResponseValidator {
            validateResponse { response ->
                if (response.status.value == 401 &&
                    response.call.request.headers.contains(HttpHeaders.Authorization) &&
                    !response.call.request.attributes.contains(ForwardedStatus)
                ) {
                    notifyUnauthorized()
                }
            }
        }
        expectSuccess = false
    }

    /**
     * Invoked (on an arbitrary thread, at most once per second) when an authenticated request
     * is rejected with 401, so the host can refresh the session or return to the login screen.
     */
    var onUnauthorized: (() -> Unit)? = null
    private var lastUnauthorizedAtMs = 0L

    internal fun notifyUnauthorized() {
        val now = com.example.newapp.shared.currentEpochMillis()
        if (now - lastUnauthorizedAtMs < 1_000L) return
        lastUnauthorizedAtMs = now
        onUnauthorized?.invoke()
    }

    val baseUrl: String
        get() = DragonClawHelpers.normalizeBaseUrl(settings.getString("api_base_url", "https://cs.fanxiaolong.uk"))

    private suspend inline fun <reified T> decodeOrThrow(response: HttpResponse, fallback: String): T {
        if (!response.status.isSuccess()) {
            val raw = runCatching { response.bodyAsText() }.getOrDefault("")
            throw ApiHttpException(
                response.status.value,
                DragonClawHelpers.parseErrorMessage(response.status.value, raw, fallback)
            )
        }
        return try {
            response.body()
        } catch (error: Exception) {
            // The parser's own words mean nothing to the reader; any other error keeps its message.
            if (error !is SerializationException && error !is ContentConvertException) throw error
            throw IllegalStateException(
                if (settings.getString("app_language", "zh") == "en") "This version of the app cannot read the server's answer. Please update the app."
                else "这个版本的应用读不懂服务器返回的内容，请更新应用后再试。",
                error
            )
        }
    }

    // --- Auth & Platform Identity ---

    suspend fun login(request: LoginRequest): LoginResponse {
        val response = client.post("$baseUrl/api/auth/login") {
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        return decodeOrThrow(response, "Login failed")
    }

    suspend fun getMe(token: String): UserProfile {
        val response = client.get("$baseUrl/api/auth/me") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Session verification failed")
    }

    suspend fun getPlatformIdentity(): PlatformIdentity {
        val response = client.get("$baseUrl/api/platform-identity")
        return decodeOrThrow(response, "Failed to load platform identity")
    }

    suspend fun getAppVersion(): AppVersionResponse {
        val response = client.get("$baseUrl/api/app-version")
        return decodeOrThrow(response, "Failed to load app version")
    }

    suspend fun getAlertCenterSummary(token: String): AlertCenterSummary {
        val response = client.get("$baseUrl/api/alert-center/summary") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load alert summary")
    }

    suspend fun getAlertCenterEvents(
        token: String,
        filter: String = "all",
        limit: Int = 80
    ): AlertCenterEventsResponse {
        val response = client.get("$baseUrl/api/alert-center/events") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("limit", limit.toString())
                when (filter.lowercase()) {
                    "unread" -> parameters.append("status", "unread")
                    "config", "security", "user_action", "system" -> parameters.append("type", filter.lowercase())
                }
            }
        }
        return decodeOrThrow(response, "Failed to load alert events")
    }

    suspend fun markAlertEventsRead(token: String, ids: List<String>): AlertCenterMutationResponse {
        val response = client.put("$baseUrl/api/alert-center/events/read") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(AlertCenterMarkReadRequest(ids = ids))
        }
        return decodeOrThrow(response, "Failed to mark alert read")
    }

    suspend fun markAllAlertEventsRead(token: String): AlertCenterMutationResponse {
        val response = client.put("$baseUrl/api/alert-center/events/read-all") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody("{}")
        }
        return decodeOrThrow(response, "Failed to mark all alerts read")
    }

    suspend fun archiveAlertEvent(token: String, eventId: String): AlertCenterMutationResponse {
        val response = client.delete("$baseUrl/api/alert-center/events/$eventId") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to archive alert event")
    }

    // --- DragonClaw AI Chat ---

    suspend fun getModels(token: String): AiModelsResponse {
        val response = client.get("$baseUrl/api/ai/models") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load AI models")
    }

    suspend fun getSuggestions(token: String, limit: Int = 8): AiSuggestionsResponse {
        val response = client.get("$baseUrl/api/ai/suggestions") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("pagePath", "/")
                parameters.append("limit", limit.toString())
            }
        }
        return decodeOrThrow(response, "Failed to load suggestions")
    }

    suspend fun enhancePrompt(token: String, request: EnhancePromptRequest): EnhancePromptResponse {
        val response = client.post("$baseUrl/api/ai/enhance-prompt") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        return decodeOrThrow(response, "Failed to enhance prompt")
    }

    suspend fun uploadFiles(token: String, drafts: List<UploadAttachmentDraft>): UploadFilesResponse {
        val response = client.submitFormWithBinaryData(
            url = "$baseUrl/api/ai/uploads",
            formData = formData {
                drafts.take(5).forEach { draft ->
                    val safeName = draft.fileName.replace("\"", "_")
                    append(
                        key = "files",
                        value = draft.bytes,
                        headers = Headers.build {
                            append(HttpHeaders.ContentType, draft.mimeType)
                            append(HttpHeaders.ContentDisposition, "filename=\"$safeName\"")
                        }
                    )
                }
            }
        ) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            timeout {
                requestTimeoutMillis = 120_000L
                socketTimeoutMillis = 120_000L
            }
        }
        return decodeOrThrow(response, "Failed to upload attachments")
    }

    suspend fun getSessions(token: String, query: String = "", limit: Int = 80): AiSessionsResponse {
        val response = client.get("$baseUrl/api/ai/sessions") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("mine", "1")
                parameters.append("pagePath", "/")
                parameters.append("limit", limit.toString())
                if (query.isNotBlank()) parameters.append("query", query.trim())
            }
        }
        return decodeOrThrow(response, "Failed to load sessions")
    }

    suspend fun getConversationListPreferences(token: String): ConversationListResponse {
        val response = client.get("$baseUrl/api/ai/conversation-list") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load conversation preferences")
    }

    suspend fun saveConversationListPreference(
        token: String,
        request: ConversationListSaveRequest
    ): ConversationListSaveResponse {
        val response = client.put("$baseUrl/api/ai/conversation-list") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        return decodeOrThrow(response, "Failed to save conversation preference")
    }

    suspend fun reorderPinnedConversations(
        token: String,
        source: String = "mine",
        order: List<String>
    ): ConversationListSaveResponse {
        val response = client.put("$baseUrl/api/ai/conversation-list") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(ConversationListReorderRequest(source = source, order = order))
        }
        return decodeOrThrow(response, "Failed to reorder pinned conversations")
    }

    suspend fun getSessionMessages(
        token: String,
        sessionId: String,
        limit: Int = 50,
        before: String? = null
    ): SessionMessagesResponse {
        val response = client.get("$baseUrl/api/ai/sessions/$sessionId/messages") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("limit", limit.toString())
                if (!before.isNullOrBlank()) parameters.append("before", before)
            }
        }
        return decodeOrThrow(response, "Failed to load session messages")
    }

    suspend fun deleteSession(token: String, sessionId: String): DeleteSessionResponse {
        val response = client.delete("$baseUrl/api/ai/sessions/$sessionId") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to delete session")
    }

    suspend fun streamChat(
        token: String,
        request: ChatStreamRequest,
        suppressUnauthorizedCallback: Boolean = false,
        onEvent: suspend (ChatStreamEvent) -> Unit
    ) {
        val bodyJson = DragonClawHelpers.lenientJson.encodeToString(ChatStreamRequest.serializer(), request)
        try {
            streamChatLines(token, bodyJson, onEvent)
        } catch (e: ApiHttpException) {
            // The iOS stream bypasses Ktor, so the response validator above never sees it.
            if (e.statusCode == 401 && !suppressUnauthorizedCallback) notifyUnauthorized()
            throw e
        }
    }

    suspend fun resolveApproval(
        token: String,
        approvalId: String,
        decision: String,
        scope: String? = null,
        approvalUrl: String? = null
    ): ApprovalResolveResponse {
        val targetUrl = if (!approvalUrl.isNullOrBlank() && approvalUrl.startsWith("/api/channels/welink-cli/approvals/")) {
            "$baseUrl$approvalUrl"
        } else {
            "$baseUrl/api/agent-workspace/approvals/${approvalId.encodeUrlPathSegment()}"
        }
        val response = client.post(targetUrl) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(ApprovalResolveRequest(decision = decision, scope = scope?.takeIf { it.isNotBlank() }))
        }
        return decodeOrThrow(response, "Failed to submit approval")
    }

    // ── 共享对话（/api/shared-conversations） ──
    private fun shareUrl(path: String) = "$baseUrl/api/shared-conversations$path"

    suspend fun getShareInbox(token: String): ShareInboxResponse {
        val response = client.get(shareUrl("/inbox")) { header("Authorization", DragonClawHelpers.normalizeBearerHeader(token)) }
        return decodeOrThrow(response, "Failed to load share invites")
    }

    suspend fun getMySharedConversations(token: String): SharedConversationsResponse {
        val response = client.get(shareUrl("/mine")) { header("Authorization", DragonClawHelpers.normalizeBearerHeader(token)) }
        return decodeOrThrow(response, "Failed to load shared conversations")
    }

    suspend fun getSharedMessageComments(token: String, sessionId: String): SharedMessageComments {
        val response = client.get(shareUrl("/session/${sessionId.encodeUrlPathSegment()}/comments")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load comments")
    }

    suspend fun addSharedMessageComment(token: String, sessionId: String, anchor: String, body: String): SharedCommentResponse {
        val response = client.post(shareUrl("/session/${sessionId.encodeUrlPathSegment()}/comments")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(SharedCommentRequest(anchor, body))
        }
        return decodeOrThrow(response, "Failed to add comment")
    }

    suspend fun respondShareInvite(token: String, shareId: String, action: String): ShareRespondResponse {
        val response = client.post(shareUrl("/invites/${shareId.encodeUrlPathSegment()}/respond")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(ShareRespondRequest(action))
        }
        return decodeOrThrow(response, "Failed to respond to invite")
    }

    suspend fun joinShareLink(token: String, linkToken: String): ShareLinkJoinResponse {
        val response = client.post(shareUrl("/link/${linkToken.encodeUrlPathSegment()}")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(ShareEmptyBody())
        }
        return decodeOrThrow(response, "Failed to open share link")
    }

    suspend fun getShareAccounts(token: String, query: String = ""): ShareAccountsResponse {
        val response = client.get(shareUrl("/accounts")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url { if (query.isNotBlank()) parameters.append("q", query.trim()) }
        }
        return decodeOrThrow(response, "Failed to load accounts")
    }

    suspend fun getShareGroups(token: String): ShareGroupsResponse {
        val response = client.get(shareUrl("/groups")) { header("Authorization", DragonClawHelpers.normalizeBearerHeader(token)) }
        return decodeOrThrow(response, "Failed to load groups")
    }

    suspend fun createShareGroup(token: String, name: String, members: List<String>): ShareGroupResponse {
        val response = client.post(shareUrl("/groups")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(ShareGroupRequest(name, members))
        }
        return decodeOrThrow(response, "Failed to save group")
    }

    suspend fun deleteShareGroup(token: String, groupId: String): ShareOkResponse {
        val response = client.delete(shareUrl("/groups/${groupId.encodeUrlPathSegment()}")) { header("Authorization", DragonClawHelpers.normalizeBearerHeader(token)) }
        return decodeOrThrow(response, "Failed to delete group")
    }

    suspend fun getShareRecent(token: String): ShareRecentResponse {
        val response = client.get(shareUrl("/recent")) { header("Authorization", DragonClawHelpers.normalizeBearerHeader(token)) }
        return decodeOrThrow(response, "Failed to load suggestions")
    }

    suspend fun prepareShare(token: String, sessionId: String, title: String): ShareResponse {
        val response = client.post(shareUrl("/session/${sessionId.encodeUrlPathSegment()}/prepare")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(SharePrepareRequest(title))
        }
        return decodeOrThrow(response, "Failed to prepare sharing")
    }

    suspend fun inviteToShare(token: String, sessionId: String, request: ShareInviteRequest): ShareInviteResponse {
        val response = client.post(shareUrl("/session/${sessionId.encodeUrlPathSegment()}/invite")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        return decodeOrThrow(response, "Failed to send invites")
    }

    suspend fun syncSharedSession(token: String, sessionId: String): ShareSyncResponse {
        val response = client.post(shareUrl("/session/${sessionId.encodeUrlPathSegment()}/sync")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(ShareEmptyBody())
        }
        return decodeOrThrow(response, "Failed to sync shared conversation")
    }

    suspend fun leaveShare(token: String, sessionId: String): ShareLeaveResponse {
        val response = client.post(shareUrl("/session/${sessionId.encodeUrlPathSegment()}/leave")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(ShareEmptyBody())
        }
        return decodeOrThrow(response, "Failed to leave shared conversation")
    }

    suspend fun removeShareMember(token: String, sessionId: String, username: String): ShareResponse {
        val response = client.post(shareUrl("/session/${sessionId.encodeUrlPathSegment()}/remove")) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(ShareRemoveRequest(username))
        }
        return decodeOrThrow(response, "Failed to remove member")
    }

    private fun String.encodeUrlPathSegment(): String =
        DragonClawHelpers.urlEncodeSegment(this)

    private suspend fun streamChatLines(
        token: String,
        bodyJson: String,
        onEvent: suspend (ChatStreamEvent) -> Unit
    ) {
        streamNdjsonPost(
            client = client,
            url = "$baseUrl/api/ai/chat",
            bearerHeader = DragonClawHelpers.normalizeBearerHeader(token),
            jsonBody = bodyJson
        ) { line ->
            val parsed = NdjsonStreamParser.parseLine(line) ?: return@streamNdjsonPost
            onEvent(parsed)
        }
    }

    // --- Voice Speech, Skills, Session Lifecycle, Schedules & Tool Nav Sync (P1) ---

    suspend fun transcribeSpeech(
        token: String,
        audioBytes: ByteArray,
        fileName: String = "voice.m4a",
        mimeType: String = "audio/mp4"
    ): SpeechRecognitionResponse {
        val safeName = fileName.replace("\"", "_")
        val response = client.submitFormWithBinaryData(
            url = "$baseUrl/api/ai/speech",
            formData = formData {
                append(
                    key = "audio",
                    value = audioBytes,
                    headers = Headers.build {
                        append(HttpHeaders.ContentType, mimeType)
                        append(HttpHeaders.ContentDisposition, "filename=\"$safeName\"")
                    }
                )
            }
        ) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            timeout {
                requestTimeoutMillis = 75_000L
                socketTimeoutMillis = 75_000L
            }
        }
        return decodeOrThrow(response, "Speech transcription failed")
    }

    suspend fun synthesizeSpeech(
        token: String,
        text: String,
        language: String = "zh",
        voice: String? = null,
        turnId: String? = null
    ): SynthesizedSpeechAudio {
        val response = client.post("$baseUrl/api/ai/speech/synthesize") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(SpeechSynthesisRequest(text = text, language = language, voice = voice, turnId = turnId))
            timeout {
                requestTimeoutMillis = 28_000L
                socketTimeoutMillis = 28_000L
            }
        }
        if (!response.status.isSuccess()) {
            val raw = response.bodyAsText()
            throw ApiHttpException(
                response.status.value,
                DragonClawHelpers.parseErrorMessage(response.status.value, raw, "Speech synthesis failed")
            )
        }
        val bytes = response.body<ByteArray>()
        val mime = response.headers[HttpHeaders.ContentType]?.substringBefore(';')?.trim()?.ifBlank { null } ?: "audio/wav"
        val model = response.headers["X-Speech-Model"]?.trim().orEmpty()
        val chosenVoice = response.headers["X-Speech-Voice"]?.trim().orEmpty()
        return SynthesizedSpeechAudio(bytes = bytes, mimeType = mime, model = model, voice = chosenVoice)
    }

    suspend fun getSkills(token: String): AgentSkillsResponse {
        val response = client.get("$baseUrl/api/ai/skills") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load skills")
    }

    suspend fun compactSession(
        token: String,
        sessionId: String,
        modelId: String? = null
    ): CompactSessionResponse {
        val response = client.post("$baseUrl/api/ai/compact") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(CompactSessionRequest(sessionId = sessionId, modelId = modelId))
            timeout {
                requestTimeoutMillis = 120_000L
                socketTimeoutMillis = 120_000L
            }
        }
        return decodeOrThrow(response, "Failed to compact context")
    }

    suspend fun getArchivedSessions(
        token: String,
        query: String = "",
        limit: Int = 40
    ): AiSessionsResponse {
        val response = client.get("$baseUrl/api/ai/sessions-archive") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("archivedOnly", "1")
                parameters.append("limit", limit.toString())
                if (query.isNotBlank()) parameters.append("query", query.trim())
            }
        }
        return decodeOrThrow(response, "Failed to load archived sessions")
    }

    suspend fun archiveSession(token: String, sessionId: String): ArchiveSessionResponse {
        val response = client.post("$baseUrl/api/ai/sessions/$sessionId/archive") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to archive session")
    }

    suspend fun unarchiveSession(token: String, sessionId: String): ArchiveSessionResponse {
        val response = client.post("$baseUrl/api/ai/sessions/$sessionId/unarchive") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to unarchive session")
    }

    suspend fun pinSession(token: String, sessionId: String, pinned: Boolean): PinSessionResponse {
        val response = client.put("$baseUrl/api/ai/sessions/$sessionId/pin") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            header("Content-Type", "application/json")
            setBody("""{"pinned":$pinned}""")
        }
        return decodeOrThrow(response, "Failed to update session pin status")
    }

    suspend fun exportSessionRawJson(token: String, sessionId: String): String {
        val response = client.get("$baseUrl/api/ai/sessions/$sessionId/export") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        val raw = runCatching { response.bodyAsText() }.getOrDefault("")
        if (!response.status.isSuccess()) {
            throw ApiHttpException(
                response.status.value,
                DragonClawHelpers.parseErrorMessage(response.status.value, raw, "Failed to export session")
            )
        }
        return raw
    }

    suspend fun getSchedules(token: String): SchedulesResponse {
        val response = client.get("$baseUrl/api/ai/schedules") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load schedules")
    }

    suspend fun createSchedule(token: String, request: CreateScheduleRequest): ScheduleMutationResponse {
        val response = client.post("$baseUrl/api/ai/schedules") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        return decodeOrThrow(response, "Failed to create schedule")
    }

    suspend fun deleteSchedule(token: String, scheduleId: String): ScheduleMutationResponse {
        val response = client.delete("$baseUrl/api/ai/schedules/$scheduleId") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to cancel schedule")
    }

    suspend fun getFavoriteNav(token: String): NavToolIdsResponse {
        val response = client.get("$baseUrl/api/favorite-nav") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load favorites")
    }

    suspend fun saveFavoriteNav(token: String, ids: List<String>): NavToolIdsResponse {
        val response = client.put("$baseUrl/api/favorite-nav") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(SaveFavoriteNavRequest(ids = ids))
        }
        return decodeOrThrow(response, "Failed to save favorites")
    }

    suspend fun getRecentNav(token: String): NavToolIdsResponse {
        val response = client.get("$baseUrl/api/recent-nav") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load recent tools")
    }

    suspend fun recordRecentNav(token: String, toolId: String): NavToolIdsResponse {
        val response = client.post("$baseUrl/api/recent-nav") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(RecordRecentNavRequest(toolId = toolId))
        }
        return decodeOrThrow(response, "Failed to record recent tool")
    }

    // --- Desktop Agent Connectors (Codex / Claude Code / Antigravity / WorkBuddy) ---

    suspend fun getDesktopAgentSessions(token: String, query: String = ""): DesktopAgentsSessionsResponse {
        val response = client.get("$baseUrl/api/desktop-agents/sessions") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            timeout { requestTimeoutMillis = 20_000L }
            url {
                if (query.isNotBlank()) parameters.append("q", query.trim())
            }
        }
        return decodeOrThrow(response, "Failed to load desktop agent sessions")
    }

    suspend fun getDesktopAgentMessages(
        token: String,
        provider: String,
        sessionId: String,
        passive: Boolean = false,
        limit: Int? = null,
        before: String? = null
    ): DesktopAgentMessagesResponse {
        val response = client.get("$baseUrl/api/desktop-agents/${provider.trim()}/sessions/${sessionId.trim()}/messages") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            timeout { requestTimeoutMillis = 25_000L }
            url {
                if (passive) parameters.append("passive", "1")
                if (limit != null && limit > 0) parameters.append("limit", limit.toString())
                if (!before.isNullOrBlank()) parameters.append("before", before.trim())
            }
        }
        return decodeOrThrow(response, "Failed to load desktop agent messages")
    }

    suspend fun getDesktopAgentModels(
        token: String,
        provider: String,
        cached: Boolean = false,
        force: Boolean = false
    ): DesktopAgentModelsResponse {
        val response = client.get("$baseUrl/api/desktop-agents/${provider.trim()}/models") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            timeout { requestTimeoutMillis = 30_000L }
            url {
                if (cached && !force) parameters.append("cached", "1")
                if (force) parameters.append("refresh", "1")
            }
        }
        return decodeOrThrow(response, "Failed to load desktop agent models")
    }

    suspend fun setDesktopAgentModel(
        token: String,
        provider: String,
        sessionId: String,
        model: String
    ): DesktopAgentSetModelResponse {
        val response = client.put("$baseUrl/api/desktop-agents/${provider.trim()}/sessions/${sessionId.trim()}/model") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(DesktopAgentSetModelRequest(model = model))
        }
        return decodeOrThrow(response, "Failed to set desktop agent model")
    }

    suspend fun sendDesktopAgentMessage(
        token: String,
        provider: String,
        sessionId: String,
        request: DesktopAgentSendRequest
    ): DesktopAgentSendResponse {
        val response = client.post("$baseUrl/api/desktop-agents/${provider.trim()}/sessions/${sessionId.trim()}/messages") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            timeout { requestTimeoutMillis = 35_000L }
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        if (response.status.value == 409) {
            val raw = response.bodyAsText()
            val parsed = runCatching {
                DragonClawHelpers.lenientJson.decodeFromString(DesktopAgentSendResponse.serializer(), raw)
            }.getOrNull()
            if (parsed != null && (parsed.draft != null || !parsed.draftLost.isNullOrBlank())) {
                return parsed.copy(status = "draft_conflict")
            }
            throw ApiHttpException(
                statusCode = 409,
                message = DragonClawHelpers.parseErrorMessage(409, raw, "Failed to send message to desktop agent")
            )
        }
        return decodeOrThrow(response, "Failed to send message to desktop agent")
    }

    suspend fun cancelDesktopAgentQueuedMessage(
        token: String,
        provider: String,
        sessionId: String,
        requestId: String
    ): DesktopAgentSendResponse {
        val response = client.delete("$baseUrl/api/desktop-agents/${provider.trim()}/sessions/${sessionId.trim()}/queue/${requestId.trim()}") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to cancel queued desktop message")
    }

    // --- Tool Hub ---

    suspend fun getCustomTools(token: String): List<CustomToolDto> {
        val response = client.get("$baseUrl/api/custom-tools") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load custom tools")
    }

    suspend fun getHomeCapabilities(token: String): HomeCapabilitiesResponse {
        val response = client.get("$baseUrl/api/home/capabilities") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load capabilities")
    }

    // --- External Metrics (KPI / SLA Monitor) ---

    suspend fun getSummary(token: String, month: Int, includeOverall: Boolean? = true): SummaryResponse {
        val response = client.get("$baseUrl/api/external/metrics/summary") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("month", month.toString())
                if (includeOverall != null) parameters.append("include_overall", includeOverall.toString())
            }
        }
        return decodeOrThrow(response, "Failed to load summary")
    }

    suspend fun getSnapshots(token: String, month: Int, limit: Int = 20): SnapshotsResponse {
        val response = client.get("$baseUrl/api/external/metrics/snapshots") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("month", month.toString())
                parameters.append("limit", limit.toString())
            }
        }
        return decodeOrThrow(response, "Failed to load snapshots")
    }

    suspend fun getSnapshotDetail(
        token: String,
        snapshotId: String,
        month: Int,
        includeOverall: Boolean? = true
    ): SnapshotDetailResponse {
        val response = client.get("$baseUrl/api/external/metrics/snapshots/$snapshotId") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("month", month.toString())
                if (includeOverall != null) parameters.append("include_overall", includeOverall.toString())
            }
        }
        return decodeOrThrow(response, "Failed to load snapshot detail")
    }

    suspend fun getMetrics(
        token: String,
        month: Int,
        category: String? = null,
        snapshotId: String? = null,
        includeOverall: Boolean? = true,
        limit: Int = 2000
    ): MetricsListResponse {
        val response = client.get("$baseUrl/api/external/metrics") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("month", month.toString())
                if (category != null) parameters.append("category", category)
                if (snapshotId != null) parameters.append("snapshot_id", snapshotId)
                if (includeOverall != null) parameters.append("include_overall", includeOverall.toString())
                parameters.append("limit", limit.toString())
            }
        }
        return decodeOrThrow(response, "Failed to load metrics")
    }

    suspend fun getFailingMetrics(
        token: String,
        month: Int,
        category: String? = null,
        snapshotId: String? = null,
        limit: Int = 2000
    ): MetricsListResponse {
        val response = client.get("$baseUrl/api/external/metrics/failing") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("month", month.toString())
                if (category != null) parameters.append("category", category)
                if (snapshotId != null) parameters.append("snapshot_id", snapshotId)
                parameters.append("limit", limit.toString())
            }
        }
        return decodeOrThrow(response, "Failed to load failing metrics")
    }

    suspend fun getAlerts(token: String, month: Int): AlertsResponse {
        val response = client.get("$baseUrl/api/external/metrics/alerts") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("month", month.toString())
            }
        }
        return decodeOrThrow(response, "Failed to load alerts")
    }

    suspend fun getTrend(
        token: String,
        metricLabel: String,
        category: String,
        days: Int = 30,
        lang: String = "zh-CN"
    ): TrendResponse {
        val response = client.get("$baseUrl/api/external/metrics/trend") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("metric_label", metricLabel)
                parameters.append("category", category)
                parameters.append("days", days.toString())
                parameters.append("lang", lang)
            }
        }
        return decodeOrThrow(response, "Failed to load trend")
    }

    // --- Hardware Devices & Pairing ---

    suspend fun getDeviceKeys(token: String): DeviceKeysResponse {
        val response = client.get("$baseUrl/api/device-keys") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load devices")
    }

    suspend fun startDevicePairing(
        token: String,
        name: String,
        kind: String = "passport"
    ): DevicePairingStartResponse {
        val response = client.post("$baseUrl/api/device-keys/pairing") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            header("Origin", baseUrl)
            contentType(ContentType.Application.Json)
            setBody(DevicePairingStartRequest(name = name, kind = kind))
        }
        return decodeOrThrow(response, "Failed to start device pairing")
    }

    suspend fun getDevicePairingStatus(token: String): DevicePairingStatusResponse {
        val response = client.get("$baseUrl/api/device-keys/pairing") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to check device pairing status")
    }

    suspend fun cancelDevicePairing(token: String): DevicePairingCancelResponse {
        val response = client.delete("$baseUrl/api/device-keys/pairing") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to cancel device pairing")
    }

    suspend fun setDeviceDisabled(
        token: String,
        deviceId: String,
        disabled: Boolean
    ): DeviceDisabledResponse {
        val response = client.post("$baseUrl/api/device-keys/${deviceId.encodeUrlPathSegment()}/disabled") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(DeviceDisabledRequest(disabled = disabled))
        }
        return decodeOrThrow(response, "Failed to update device status")
    }

    suspend fun sendDeviceTestAlert(
        token: String,
        deviceId: String? = null
    ): DeviceTestAlertResponse {
        val path = if (deviceId.isNullOrBlank()) {
            "$baseUrl/api/device-keys/test-alert"
        } else {
            "$baseUrl/api/device-keys/${deviceId.encodeUrlPathSegment()}/test-alert"
        }
        val response = client.post(path) {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody("{}")
        }
        return decodeOrThrow(response, "Failed to send test alert")
    }

    suspend fun revokeDeviceKey(
        token: String,
        deviceId: String
    ): DeviceRevokeResponse {
        val response = client.delete("$baseUrl/api/device-keys/${deviceId.encodeUrlPathSegment()}") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to remove device")
    }

    // --- Voiceprints & Device Recordings ---

    suspend fun getVoicePeople(token: String): VoicePeopleOverviewResponse {
        val response = client.get("$baseUrl/api/voice-people") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load voiceprints")
    }

    suspend fun updateVoicePerson(
        token: String,
        personId: String,
        name: String? = null,
        canAsk: Boolean? = null
    ): VoicePeopleOverviewResponse {
        val response = client.post("$baseUrl/api/voice-people/${personId.encodeUrlPathSegment()}") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            // Naming a stranger rewrites the summary of every recording they are in.
            if (name != null) timeout { requestTimeoutMillis = SLOW_REQUEST_MS; socketTimeoutMillis = SLOW_REQUEST_MS }
            setBody(VoicePersonUpdateRequest(name = name, canAsk = canAsk))
        }
        return decodeOrThrow(response, "Failed to update voiceprint")
    }

    suspend fun deleteVoicePerson(
        token: String,
        personId: String
    ): VoicePeopleOverviewResponse {
        val response = client.delete("$baseUrl/api/voice-people/${personId.encodeUrlPathSegment()}") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to delete voiceprint")
    }

    /** Every recording of the account, also those where the speakers were not told apart. */
    suspend fun getDeviceRecordings(token: String): DeviceRecordingsResponse {
        val response = client.get("$baseUrl/api/device-recordings") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url { parameters.append("all", "1") }
        }
        return decodeOrThrow(response, "Failed to load device recordings")
    }

    /** Whether this speaker's voice is clear enough to be remembered. */
    suspend fun checkRecordingSpeaker(
        token: String,
        recordingId: String,
        name: String
    ): SpeakerCheckResponse {
        val response = client.get("$baseUrl/api/device-recordings/${recordingId.encodeUrlPathSegment()}/speaker") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url { parameters.append("name", name) }
        }
        return decodeOrThrow(response, "Failed to check speaker")
    }

    suspend fun renameRecordingSpeaker(
        token: String,
        recordingId: String,
        request: RenameRecordingSpeakerRequest
    ): RenameRecordingSpeakerResponse {
        val response = client.post("$baseUrl/api/device-recordings/${recordingId.encodeUrlPathSegment()}/speaker") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            timeout { requestTimeoutMillis = SLOW_REQUEST_MS; socketTimeoutMillis = SLOW_REQUEST_MS }
            setBody(request)
        }
        return decodeOrThrow(response, "Failed to rename speaker")
    }

    // --- Desktop Agent Quotas & Settings ---

    suspend fun getDesktopAgentQuotas(
        token: String,
        refresh: Boolean = false
    ): DesktopAgentsQuotaResponse {
        val response = client.get("$baseUrl/api/desktop-agents/quota") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            if (refresh) {
                url { parameters.append("refresh", "1") }
            }
            timeout {
                requestTimeoutMillis = 35_000L
                socketTimeoutMillis = 35_000L
            }
        }
        return decodeOrThrow(response, "Failed to load desktop agent quotas")
    }

    suspend fun getDesktopQuotaHistory(
        token: String,
        provider: String,
        days: Int
    ): QuotaHistoryResponse {
        val response = client.get("$baseUrl/api/desktop-agents/quota/history") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                parameters.append("provider", provider)
                parameters.append("days", days.toString())
            }
        }
        return decodeOrThrow(response, "Failed to load quota history")
    }

    suspend fun getDesktopAgentSettings(token: String): DesktopAgentSettingsResponse {
        val response = client.get("$baseUrl/api/desktop-agents/settings") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load desktop agent settings")
    }

    suspend fun saveDesktopAgentSettings(
        token: String,
        request: DesktopAgentSettingsUpdateRequest
    ): DesktopAgentSettingsSaveResponse {
        val response = client.put("$baseUrl/api/desktop-agents/settings") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        return decodeOrThrow(response, "Failed to save desktop agent settings")
    }

    // --- Account & Security ---

    suspend fun changeOwnPassword(
        token: String,
        currentPassword: String,
        newPassword: String
    ): SimpleSuccessResponse {
        val response = client.put("$baseUrl/api/auth/me/password") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(ChangeOwnPasswordRequest(currentPassword = currentPassword, newPassword = newPassword))
        }
        return decodeOrThrow(response, "Failed to change password")
    }

    suspend fun getAuthSecuritySettings(token: String): AuthSecuritySettings {
        val response = client.get("$baseUrl/api/auth/security/settings") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load security settings")
    }

    suspend fun saveAuthSecuritySettings(
        token: String,
        request: AuthSecuritySettingsUpdateRequest
    ): AuthSecuritySettings {
        val response = client.put("$baseUrl/api/auth/security/settings") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        return decodeOrThrow(response, "Failed to save security settings")
    }

    suspend fun getAuthSecurityLocks(token: String): List<AuthSecurityLockItem> {
        val response = client.get("$baseUrl/api/auth/security/locks") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load active security locks")
    }

    suspend fun unlockAuthSecurityLock(
        token: String,
        lockKey: String
    ): SimpleSuccessResponse {
        val response = client.delete("$baseUrl/api/auth/security/locks/${lockKey.encodeUrlPathSegment()}") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to unlock account or IP")
    }

    suspend fun getAuthUsers(token: String): List<AuthUserSummary> {
        val response = client.get("$baseUrl/api/auth/users") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load users")
    }

    suspend fun createAuthUser(
        token: String,
        request: CreateAuthUserRequest
    ): SimpleSuccessResponse {
        val response = client.post("$baseUrl/api/auth/users") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(request)
        }
        return decodeOrThrow(response, "Failed to create user")
    }

    suspend fun resetAuthUserPassword(
        token: String,
        username: String,
        password: String
    ): SimpleSuccessResponse {
        val response = client.put("$baseUrl/api/auth/users/${username.encodeUrlPathSegment()}/password") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(ResetAuthUserPasswordRequest(password = password))
        }
        return decodeOrThrow(response, "Failed to reset user password")
    }

    suspend fun deleteAuthUser(
        token: String,
        username: String,
        purge: Boolean = false
    ): SimpleSuccessResponse {
        val response = client.delete("$baseUrl/api/auth/users/${username.encodeUrlPathSegment()}") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            if (purge) {
                url { parameters.append("purge", "1") }
            }
        }
        return decodeOrThrow(response, "Failed to delete user")
    }

    // --- Global Approval Inbox ---

    suspend fun getApprovalInbox(token: String): ApprovalInboxResponse {
        val response = client.get("$baseUrl/api/agent-workspace/inbox") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load approval inbox")
    }

    // --- Unified Fish Audio Read-Aloud Voices & Device Favorite Voices ---

    suspend fun getReadAloudStatus(token: String): ReadAloudStatusResponse {
        val response = client.get("$baseUrl/api/ai/speech/read-aloud") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load reading voices")
    }

    suspend fun saveReadAloudVoice(token: String, voiceId: String): ReadAloudStatusResponse {
        val response = client.put("$baseUrl/api/ai/speech/read-aloud/voice") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(SaveReadAloudVoiceRequest(voiceId = voiceId))
        }
        return decodeOrThrow(response, "Failed to save default reading voice")
    }

    suspend fun getDeviceVoices(token: String): DeviceVoicesListResponse {
        val response = client.get("$baseUrl/api/device-keys/voices") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to load device voices")
    }

    suspend fun findDeviceFavoriteVoice(token: String, link: String): DeviceFavoriteVoiceItem {
        val response = client.get("$baseUrl/api/device-keys/voices/find") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url { parameters.append("link", link) }
        }
        return decodeOrThrow(response, "Failed to find Fish Audio voice")
    }

    suspend fun addDeviceFavoriteVoice(token: String, link: String): DeviceFavoriteVoiceItem {
        val response = client.post("$baseUrl/api/device-keys/voices") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            setBody(AddDeviceFavoriteVoiceRequest(link = link))
        }
        return decodeOrThrow(response, "Failed to add favorite voice")
    }

    suspend fun removeDeviceFavoriteVoice(token: String, voiceId: String): SimpleSuccessResponse {
        val response = client.delete("$baseUrl/api/device-keys/voices/${voiceId.encodeUrlPathSegment()}") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, "Failed to remove favorite voice")
    }

    suspend fun getApprovalPushSettings(token: String): ApprovalPushOverview =
        getJson(token, "/api/agent-workspace/inbox/settings", "Failed to load approval push settings")

    suspend fun saveApprovalPushSettings(token: String, settings: ApprovalPushSettings): ApprovalPushSaveResponse =
        sendJson(token, HttpMethod.Put, "/api/agent-workspace/inbox/settings", settings, "Failed to save approval push settings")

    suspend fun testApprovalPush(token: String, settings: ApprovalPushSettings): ApprovalPushTestResponse =
        sendJson(token, HttpMethod.Post, "/api/agent-workspace/inbox/test", settings, "Failed to send test message")

    // --- AI Models & Providers ---

    suspend fun getAiSettings(token: String): AiSettingsOverview =
        getJson(token, "/api/ai-settings", "Failed to load AI models")

    suspend fun saveAiSettings(token: String, patch: AiProfilePatch): AiSettingsOverview =
        sendJson(token, HttpMethod.Put, "/api/ai-settings", patch, "Failed to save AI models")

    suspend fun saveAiProfile(token: String, profileId: String, patch: AiProfilePatch): AiSettingsOverview =
        sendJson(token, HttpMethod.Put, "/api/ai-settings/profiles/${profileId.encodeUrlPathSegment()}", patch, "Failed to save provider")

    suspend fun activateAiProfile(token: String, profileId: String): AiSettingsOverview =
        sendJson(token, HttpMethod.Post, "/api/ai-settings/profiles/${profileId.encodeUrlPathSegment()}/activate", EmptyBody(), "Failed to set default model")

    /** Never throws for a failed test: the reason comes back in the result. */
    suspend fun testAiProfile(token: String, profileId: String, request: AiConnectionTestRequest): AiConnectionTestResult {
        val response = client.post("$baseUrl/api/ai-settings/profiles/${profileId.encodeUrlPathSegment()}/test") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            attributes.put(ForwardedStatus, true)
            setBody(request)
        }
        if (response.status.isSuccess()) return response.body()
        val raw = runCatching { response.bodyAsText() }.getOrDefault("")
        val failure = runCatching {
            DragonClawHelpers.lenientJson.decodeFromString(AiConnectionTestResult.serializer(), raw)
        }.getOrNull()
        return (failure ?: AiConnectionTestResult()).let {
            if (it.error.isNotBlank()) it
            else it.copy(error = DragonClawHelpers.parseErrorMessage(response.status.value, raw, "Test failed"))
        }
    }

    // --- Vault ---

    suspend fun getVaultLogins(token: String): VaultLoginsResponse =
        getJson(token, "/api/vault", "Failed to load vault")

    suspend fun getVaultSecrets(token: String): VaultSecretsResponse =
        getJson(token, "/api/vault/secrets", "Failed to load secrets")

    suspend fun createVaultLogin(token: String, request: VaultLoginRequest): OkResponse =
        sendJson(token, HttpMethod.Post, "/api/vault", request, "Failed to save login")

    suspend fun updateVaultLogin(token: String, id: String, request: VaultLoginRequest): OkResponse =
        sendJson(token, HttpMethod.Put, "/api/vault/${id.encodeUrlPathSegment()}", request, "Failed to save login")

    suspend fun deleteVaultLogin(token: String, id: String): OkResponse =
        sendJson(token, HttpMethod.Delete, "/api/vault/${id.encodeUrlPathSegment()}", EmptyBody(), "Failed to delete login")

    suspend fun revealVaultLogin(token: String, id: String, accountPassword: String): VaultRevealResponse =
        sendJson(token, HttpMethod.Post, "/api/vault/${id.encodeUrlPathSegment()}/reveal", VaultRevealRequest(accountPassword), "Failed to show password")

    suspend fun createVaultSecret(token: String, request: VaultSecretRequest): OkResponse =
        sendJson(token, HttpMethod.Post, "/api/vault/secrets", request, "Failed to save secret")

    suspend fun updateVaultSecret(token: String, id: String, request: VaultSecretRequest): OkResponse =
        sendJson(token, HttpMethod.Put, "/api/vault/secrets/${id.encodeUrlPathSegment()}", request, "Failed to save secret")

    suspend fun deleteVaultSecret(token: String, id: String): OkResponse =
        sendJson(token, HttpMethod.Delete, "/api/vault/secrets/${id.encodeUrlPathSegment()}", EmptyBody(), "Failed to delete secret")

    suspend fun revealVaultSecret(token: String, id: String, accountPassword: String): VaultRevealResponse =
        sendJson(token, HttpMethod.Post, "/api/vault/secrets/${id.encodeUrlPathSegment()}/reveal", VaultRevealRequest(accountPassword), "Failed to show secret")

    suspend fun setVaultNeverSave(token: String, origin: String, never: Boolean): OkResponse =
        sendJson(token, HttpMethod.Post, "/api/vault/sites/never-save", VaultNeverSaveRequest(origin, never), "Failed to update site")

    // --- Agent tools, Skills & MCP ---

    suspend fun getAgentToolCatalog(token: String): AgentToolCatalog =
        getJson(token, "/api/agent-mcp/catalog", "Failed to load tools")

    suspend fun setAgentToolAccess(token: String, request: AgentToolAccessRequest): OkResponse =
        sendJson(token, HttpMethod.Patch, "/api/agent-mcp/catalog/access", request, "Failed to change tool access")

    suspend fun getMcpServers(token: String): McpServersResponse =
        getJson(token, "/api/agent-mcp/servers", "Failed to load MCP servers")

    suspend fun setMcpServerEnabled(token: String, id: String, enabled: Boolean): McpServerResponse =
        sendJson(token, HttpMethod.Patch, "/api/agent-mcp/servers/${id.encodeUrlPathSegment()}", EnabledRequest(enabled), "Failed to change MCP server")

    suspend fun testMcpServer(token: String, id: String): McpServerResponse =
        sendJson(token, HttpMethod.Post, "/api/agent-mcp/servers/${id.encodeUrlPathSegment()}/test", EmptyBody(), "Failed to test MCP server", SLOW_REQUEST_MS)

    suspend fun getManagedSkills(token: String): ManagedSkillsResponse =
        getJson(token, "/api/agent-skills?includeHidden=1", "Failed to load Skills")

    suspend fun setSkillEnabled(token: String, id: String, enabled: Boolean): SkillEnabledResponse =
        sendJson(token, HttpMethod.Patch, "/api/agent-skills/${id.encodeUrlPathSegment()}/enabled", EnabledRequest(enabled), "Failed to change Skill")

    // --- Channels ---

    suspend fun getChannelStatus(token: String, channel: String): ChannelStatusItem =
        getJson(token, "/api/channels/${channel.encodeUrlPathSegment()}/status", "Failed to load channel status")

    suspend fun setChannelEnabled(token: String, channel: String, enabled: Boolean): OkResponse =
        sendJson(token, HttpMethod.Put, "/api/channels/${channel.encodeUrlPathSegment()}/config", EnabledRequest(enabled), "Failed to change channel", SLOW_REQUEST_MS)

    suspend fun restartChannel(token: String, channel: String): OkResponse =
        sendJson(token, HttpMethod.Post, "/api/channels/${channel.encodeUrlPathSegment()}/restart", EmptyBody(), "Failed to reconnect", SLOW_REQUEST_MS)

    suspend fun testChannel(token: String, channel: String): ChannelTestResponse =
        sendJson(token, HttpMethod.Post, "/api/channels/${channel.encodeUrlPathSegment()}/test", EmptyBody(), "Failed to test channel", SLOW_REQUEST_MS)

    suspend fun getChannelTargets(
        token: String,
        channel: String,
        kind: String,
        query: String,
        pushableOnly: Boolean
    ): ChannelTargetsResponse {
        val response = client.get("$baseUrl/api/channels/${channel.encodeUrlPathSegment()}/targets") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            url {
                if (kind.isNotBlank()) parameters.append("kind", kind)
                if (query.isNotBlank()) parameters.append("q", query)
                if (pushableOnly) parameters.append("pushable", "1")
                parameters.append("limit", "200")
            }
        }
        return decodeOrThrow(response, "Failed to load contacts")
    }

    private suspend inline fun <reified T> getJson(token: String, path: String, fallback: String): T {
        val response = client.get("$baseUrl$path") {
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
        }
        return decodeOrThrow(response, fallback)
    }

    private suspend inline fun <reified B : Any, reified T> sendJson(
        token: String,
        method: HttpMethod,
        path: String,
        body: B,
        fallback: String,
        timeoutMs: Long? = null
    ): T {
        val response = client.request("$baseUrl$path") {
            this.method = method
            header("Authorization", DragonClawHelpers.normalizeBearerHeader(token))
            contentType(ContentType.Application.Json)
            timeoutMs?.let { timeout { requestTimeoutMillis = it; socketTimeoutMillis = it } }
            setBody(body)
        }
        return decodeOrThrow(response, fallback)
    }

    private companion object {
        /** Connecting to WeChat, WeLink or an MCP server can take most of a minute. */
        const val SLOW_REQUEST_MS = 90_000L
    }
}
