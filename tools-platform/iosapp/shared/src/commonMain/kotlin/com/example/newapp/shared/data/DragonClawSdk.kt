package com.example.newapp.shared.data

import com.example.newapp.shared.SettingsManager
import com.example.newapp.shared.currentEpochMillis
import com.example.newapp.shared.model.*
import com.example.newapp.shared.network.DragonClawApiClient
import com.example.newapp.shared.util.DragonClawHelpers
import com.example.newapp.shared.util.SessionGrouping
import com.example.newapp.shared.util.VoicePersonaCatalog
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** Cancellation token returned to Swift / Android callers for async operations and SSE/NDJSON streams. */
class TaskHandle(private val job: Job) {
    fun cancel() {
        job.cancel()
    }
}

/** How a cold-start check of the saved token ended. */
enum class SessionRestoreOutcome {
    /** Server confirmed the token. */
    VALID,
    /** Server could not be reached; the token may still be good. */
    OFFLINE,
    /** Server rejected the token (401 / 403). */
    EXPIRED
}

/**
 * Shared KMP SDK exposed to both iOS (SwiftUI via callback + TaskHandle bridges)
 * and Android (Jetpack Compose via suspend methods or callback bridges).
 */
class DragonClawSdk(
    val settings: SettingsManager = SettingsManager(),
    val api: DragonClawApiClient = DragonClawApiClient(settings)
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val reauthMutex = Mutex()
    private var lastSilentReauthAtMs = 0L
    private var onTokenRefreshed: ((String, String, String, Boolean) -> Unit)? = null

    // --- Persisted Settings ---

    fun getBaseUrl(): String = DragonClawHelpers.normalizeBaseUrl(settings.getString(KEY_BASE_URL, DEFAULT_BASE_URL))

    fun saveBaseUrl(url: String) {
        settings.saveString(KEY_BASE_URL, DragonClawHelpers.normalizeBaseUrl(url))
    }

    fun getLanguage(): String = settings.getString(KEY_LANGUAGE, "zh").let { if (it == "en") "en" else "zh" }

    fun saveLanguage(language: String) {
        settings.saveString(KEY_LANGUAGE, if (language == "en") "en" else "zh")
    }

    fun getThemeMode(): String = settings.getString(KEY_THEME, "light").let { if (it == "dark") "dark" else "light" }

    fun saveThemeMode(mode: String) {
        settings.saveString(KEY_THEME, if (mode == "dark") "dark" else "light")
    }

    fun getRememberMe(): Boolean = settings.getBoolean(KEY_REMEMBER_ME, true)

    fun saveRememberMe(remember: Boolean) {
        settings.saveBoolean(KEY_REMEMBER_ME, remember)
        if (!remember) {
            settings.removeSecret(KEY_SAVED_PASSWORD)
            settings.saveBoolean(KEY_AUTO_LOGIN, false)
        }
    }

    fun getAutoLogin(): Boolean = settings.getBoolean(KEY_AUTO_LOGIN, false)

    fun saveAutoLogin(autoLogin: Boolean) {
        settings.saveBoolean(KEY_AUTO_LOGIN, autoLogin)
    }

    fun getSavedUsername(): String = settings.getString(KEY_USERNAME, "")

    fun getSavedPassword(): String = settings.getSecret(KEY_SAVED_PASSWORD)

    fun getSavedToken(): String = settings.getSecret(KEY_TOKEN)

    /** True when a silent re-login is possible after the token expires. */
    fun canReauthenticate(): Boolean =
        getRememberMe() && getSavedUsername().isNotBlank() && getSavedPassword().isNotEmpty()

    fun getSavedRole(): String = settings.getString(KEY_ROLE, "user")

    fun getSelectedModelId(): String = settings.getString(KEY_SELECTED_MODEL, "")

    fun saveSelectedModelId(modelId: String) {
        settings.saveString(KEY_SELECTED_MODEL, modelId.trim())
    }

    fun getVoicePersonaId(): String =
        VoicePersonaCatalog.normalizeVoiceId(
            settings.getString(VoicePersonaCatalog.SETTINGS_KEY_VOICE_ID, VoicePersonaCatalog.DEFAULT_VOICE_ID)
        )

    fun saveVoicePersonaId(voiceId: String) {
        settings.saveString(
            VoicePersonaCatalog.SETTINGS_KEY_VOICE_ID,
            VoicePersonaCatalog.normalizeVoiceId(voiceId)
        )
    }

    fun isPinnedSessionsCollapsed(): Boolean = settings.getBoolean(KEY_PINNED_COLLAPSED, false)

    fun setPinnedSessionsCollapsed(collapsed: Boolean) {
        settings.saveBoolean(KEY_PINNED_COLLAPSED, collapsed)
    }

    val conversationCache: ConversationCacheManager by lazy {
        ConversationCacheManager().also {
            it.configureScope(getBaseUrl(), getSavedUsername())
        }
    }

    fun syncConversationCacheScope(username: String = getSavedUsername()) {
        conversationCache.configureScope(getBaseUrl(), username)
    }

    fun clearConversationCache() {
        syncConversationCacheScope()
        conversationCache.clearCurrentScope()
    }

    fun currentTimestampMs(): Long = currentEpochMillis()

    fun shouldRefreshSessions(lastSyncedMs: Long, minIntervalMs: Long = 18_000L): Boolean {
        if (lastSyncedMs <= 0L) return true
        val elapsed = currentEpochMillis() - lastSyncedMs
        return elapsed < 0L || elapsed >= minIntervalMs
    }

    fun saveSessionAuth(
        token: String,
        username: String,
        password: String?,
        role: String,
        rememberMe: Boolean,
        autoLogin: Boolean
    ) {
        val cleanToken = DragonClawHelpers.stripBearerPrefix(token)
        settings.saveBoolean(KEY_REMEMBER_ME, rememberMe)
        settings.saveBoolean(KEY_AUTO_LOGIN, autoLogin)
        settings.saveSecret(KEY_TOKEN, cleanToken)
        settings.saveString(KEY_USERNAME, username)
        settings.saveString(KEY_ROLE, role.ifBlank { "user" })
        if (rememberMe && password != null) {
            settings.saveSecret(KEY_SAVED_PASSWORD, password)
        } else {
            settings.removeSecret(KEY_SAVED_PASSWORD)
        }
        syncConversationCacheScope(username)
    }

    fun clearSessionAuth(keepUsername: Boolean = true) {
        settings.removeSecret(KEY_TOKEN)
        settings.removeKey(KEY_ROLE)
        settings.saveBoolean(KEY_AUTO_LOGIN, false)
        if (!keepUsername) {
            settings.removeKey(KEY_USERNAME)
            settings.removeSecret(KEY_SAVED_PASSWORD)
        }
    }

    fun getCurrentMonth(): Int = settings.getCurrentMonth()

    fun getAppVersion(): String = settings.getAppVersion()

    fun buildToolUrl(routePath: String): String {
        return com.example.newapp.shared.util.ToolNavigation.buildUrl(getBaseUrl(), routePath)
    }

    /**
     * True only when [url] points at the configured platform server (same scheme, host and port).
     * Credentials must never be attached to, or seeded into, any other origin.
     */
    fun isPlatformOrigin(url: String): Boolean {
        val target = runCatching { io.ktor.http.Url(url) }.getOrNull() ?: return false
        val base = runCatching { io.ktor.http.Url(getBaseUrl()) }.getOrNull() ?: return false
        return target.host.isNotEmpty() &&
            target.host.equals(base.host, ignoreCase = true) &&
            target.port == base.port &&
            target.protocol.name == base.protocol.name
    }

    fun groupSessionsByDate(sessions: List<AiSessionSummary>): List<SessionGroup> =
        SessionGrouping.groupSessions(sessions, currentEpochMillis())

    fun groupSidebarSessions(
        aiSessions: List<AiSessionSummary>,
        desktopSessions: List<DesktopAgentSessionSummary>,
        searchQuery: String = ""
    ): List<UnifiedSessionGroup> =
        SessionGrouping.groupSidebarSessions(aiSessions, desktopSessions, searchQuery, currentEpochMillis())

    fun groupSidebarSessions(
        aiSessions: List<AiSessionSummary>,
        desktopSessions: List<DesktopAgentSessionSummary>,
        searchQuery: String = "",
        preferences: List<ConversationListPreferenceItem> = emptyList(),
        shared: List<SharedConversation> = emptyList()
    ): List<UnifiedSessionGroup> =
        SessionGrouping.groupSidebarSessions(aiSessions, desktopSessions, searchQuery, currentEpochMillis(), preferences, shared)

    fun shouldCollapseSharedGroup(bucket: SessionBucket, isSharedCollapsed: Boolean, searchQuery: String): Boolean =
        SessionGrouping.shouldCollapseSharedGroup(bucket, isSharedCollapsed, searchQuery)

    fun applyConversationPreferencesToAi(
        sessions: List<AiSessionSummary>,
        preferences: List<ConversationListPreferenceItem>
    ): List<AiSessionSummary> =
        SessionGrouping.applyPreferencesToAiSessions(sessions, preferences)

    fun applyConversationPreferencesToDesktop(
        sessions: List<DesktopAgentSessionSummary>,
        preferences: List<ConversationListPreferenceItem>
    ): List<DesktopAgentSessionSummary> =
        SessionGrouping.applyPreferencesToDesktopSessions(sessions, preferences)

    fun mergeArchivedAiSessions(
        archivedApiItems: List<AiSessionSummary>,
        activeAiItems: List<AiSessionSummary>,
        preferences: List<ConversationListPreferenceItem>,
        searchQuery: String = ""
    ): List<AiSessionSummary> =
        SessionGrouping.mergeArchivedAiSessions(archivedApiItems, activeAiItems, preferences, searchQuery)

    fun preferenceTargetForDesktop(
        provider: String,
        sessionId: String,
        preferences: List<ConversationListPreferenceItem>
    ): Pair<String, String> =
        SessionGrouping.preferenceTargetForDesktop(provider, sessionId, preferences)

    fun withPreferencePinned(
        preferences: List<ConversationListPreferenceItem>,
        source: String,
        id: String,
        pinned: Boolean
    ): List<ConversationListPreferenceItem> =
        SessionGrouping.upsertPreference(preferences, source, id, setPinned = pinned)

    fun withPreferenceArchived(
        preferences: List<ConversationListPreferenceItem>,
        source: String,
        id: String,
        archived: Boolean
    ): List<ConversationListPreferenceItem> =
        SessionGrouping.upsertPreference(preferences, source, id, setArchived = archived)

    fun withPreferenceTitle(
        preferences: List<ConversationListPreferenceItem>,
        source: String,
        id: String,
        title: String
    ): List<ConversationListPreferenceItem> =
        SessionGrouping.upsertPreference(preferences, source, id, setTitle = title)

    fun withPreferenceServerItem(
        preferences: List<ConversationListPreferenceItem>,
        item: ConversationListPreferenceItem
    ): List<ConversationListPreferenceItem> {
        val list = preferences.toMutableList()
        val idx = list.indexOfFirst { it.source == item.source && it.id == item.id }
        if (idx >= 0) list[idx] = item else list.add(item)
        return list
    }

    fun movePinnedEntryOrder(
        groups: List<UnifiedSessionGroup>,
        preferences: List<ConversationListPreferenceItem>,
        stableKey: String,
        moveUp: Boolean
    ): List<String>? =
        SessionGrouping.movePinnedEntryOrder(groups, preferences, stableKey, moveUp)

    fun reorderPinnedEntries(
        groups: List<UnifiedSessionGroup>,
        preferences: List<ConversationListPreferenceItem>,
        orderedStableKeys: List<String>
    ): List<String>? =
        SessionGrouping.reorderPinnedEntries(groups, preferences, orderedStableKeys)

    fun applyLocalPinOrder(
        preferences: List<ConversationListPreferenceItem>,
        source: String = "mine",
        orderedIds: List<String>
    ): List<ConversationListPreferenceItem> =
        SessionGrouping.applyLocalPinOrder(preferences, source, orderedIds)

    fun mapHistoryMessages(items: List<SessionMessageItem>): List<ChatMessage> =
        DragonClawHelpers.mapStoredMessages(items, baseUrl = getBaseUrl())

    fun mergeMessages(messages: List<ChatMessage>): List<ChatMessage> =
        DragonClawHelpers.mergeConsecutiveAssistantMessages(messages)

    fun mergeDesktopTailItems(
        existing: List<DesktopAgentMessageItem>,
        incomingTail: List<DesktopAgentMessageItem>
    ): List<DesktopAgentMessageItem> =
        DragonClawHelpers.mergeDesktopTailItems(existing, incomingTail)

    fun isBusyQueueableError(errorText: String?): Boolean =
        DragonClawHelpers.isBusyQueueableError(errorText)

    fun mapDesktopAgentMessages(items: List<DesktopAgentMessageItem>): List<ChatMessage> =
        DragonClawHelpers.mapDesktopAgentMessages(items, baseUrl = getBaseUrl())

    fun appendFilesToPrompt(text: String, files: List<UploadedFileInfo>, language: String): String =
        DragonClawHelpers.appendUploadedFilesPrompt(text, files, language)

    fun attachmentsFromUploadedFiles(files: List<UploadedFileInfo>): List<ChatAttachment> =
        DragonClawHelpers.attachmentsFromUploadedFiles(files, baseUrl = getBaseUrl())

    fun extractMessageAttachmentsAndCleanText(
        rawContent: String,
        existingAttachments: List<ChatAttachment> = emptyList()
    ): Pair<String, List<ChatAttachment>> =
        DragonClawHelpers.extractMessageAttachmentsAndCleanText(rawContent, baseUrl = getBaseUrl(), existingAttachments = existingAttachments)

    fun resolveImageUrl(rawSrc: String): String =
        DragonClawHelpers.resolveImageSourceUrl(getBaseUrl(), rawSrc)

    fun filterStarterPrompts(suggestions: List<AiSuggestion>, language: String, limit: Int = 3): List<String> =
        DragonClawHelpers.filterStarterPrompts(suggestions, language, limit)

    fun mergeToolCatalog(remoteTools: List<CustomToolDto>): List<PlatformTool> =
        ToolCatalogMerger.merge(remoteTools)

    // ── 共享对话 ──
    fun fetchShareInbox(
        token: String,
        onSuccess: (ShareInboxResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.getShareInbox(token) }, onSuccess = onSuccess, onError = onError)

    fun fetchSharedConversations(
        token: String,
        onSuccess: (SharedConversationsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.getMySharedConversations(token) }, onSuccess = onSuccess, onError = onError)

    fun respondShareInvite(
        token: String,
        shareId: String,
        action: String,
        onSuccess: (ShareRespondResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.respondShareInvite(token, shareId, action) }, onSuccess = onSuccess, onError = onError)

    fun joinShareLink(
        token: String,
        linkToken: String,
        onSuccess: (ShareLinkJoinResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.joinShareLink(token, linkToken) }, onSuccess = onSuccess, onError = onError)

    fun fetchShareAccounts(
        token: String,
        query: String = "",
        onSuccess: (ShareAccountsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.getShareAccounts(token, query) }, onSuccess = onSuccess, onError = onError)

    fun fetchShareGroups(
        token: String,
        onSuccess: (ShareGroupsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.getShareGroups(token) }, onSuccess = onSuccess, onError = onError)

    fun createShareGroup(
        token: String,
        name: String,
        members: List<String>,
        onSuccess: (ShareGroupResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.createShareGroup(token, name, members) }, onSuccess = onSuccess, onError = onError)

    fun deleteShareGroup(
        token: String,
        groupId: String,
        onSuccess: (ShareOkResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.deleteShareGroup(token, groupId) }, onSuccess = onSuccess, onError = onError)

    fun fetchShareRecent(
        token: String,
        onSuccess: (ShareRecentResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.getShareRecent(token) }, onSuccess = onSuccess, onError = onError)

    fun prepareShare(
        token: String,
        sessionId: String,
        title: String,
        onSuccess: (ShareResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.prepareShare(token, sessionId, DragonClawHelpers.cleanShareTitle(title)) }, onSuccess = onSuccess, onError = onError)

    fun inviteToShare(
        token: String,
        sessionId: String,
        title: String,
        usernames: List<String>,
        groupIds: List<String>,
        onSuccess: (ShareInviteResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.inviteToShare(token, sessionId, ShareInviteRequest(DragonClawHelpers.cleanShareTitle(title), usernames, groupIds)) }, onSuccess = onSuccess, onError = onError)

    fun syncSharedSession(
        token: String,
        sessionId: String,
        onSuccess: (ShareSyncResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.syncSharedSession(token, sessionId) }, onSuccess = onSuccess, onError = onError)

    fun leaveShare(
        token: String,
        sessionId: String,
        onSuccess: (ShareLeaveResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.leaveShare(token, sessionId) }, onSuccess = onSuccess, onError = onError)

    fun removeShareMember(
        token: String,
        sessionId: String,
        username: String,
        onSuccess: (ShareResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(block = { api.removeShareMember(token, sessionId, username) }, onSuccess = onSuccess, onError = onError)

    /** 共享链接（网页端生成的 /?share=xxx，也接受整段 URL）里的令牌；不是共享链接返回 null */
    fun shareTokenFromLink(text: String): String? =
        Regex("[?&]share=([A-Za-z0-9_-]{8,80})").find(text.trim())?.groupValues?.get(1)
            ?: text.trim().takeIf { Regex("^[A-Za-z0-9_-]{16,80}$").matches(it) }

    /** 共享链接的完整地址（复制 / 系统分享用） */
    fun absoluteShareLink(link: String): String =
        if (link.startsWith("http://") || link.startsWith("https://")) link else getBaseUrl().trimEnd('/') + "/" + link.trimStart('/')

    fun cleanTitle(raw: String): String = DragonClawHelpers.cleanShareTitle(raw)

    fun sortShareAccounts(accounts: List<ShareAccount>, query: String, recent: List<ShareRecentUser>): List<ShareAccount> =
        DragonClawHelpers.sortShareAccounts(accounts, query, recent)

    fun isSharedSessionsCollapsed(): Boolean = settings.getBoolean(KEY_SHARED_COLLAPSED, false)

    fun setSharedSessionsCollapsed(collapsed: Boolean) {
        settings.saveBoolean(KEY_SHARED_COLLAPSED, collapsed)
    }

    // --- Callback-based Async Bridges (iOS SwiftUI friendly + main-thread safe) ---

    private fun <T> runAsync(
        block: suspend () -> T,
        onSuccess: (T) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle {
        val job = scope.launch {
            try {
                val result = block()
                withContext(Dispatchers.Main) {
                    onSuccess(result)
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (t: Throwable) {
                val msg = t.message?.takeIf { it.isNotBlank() } ?: "Unknown error"
                withContext(Dispatchers.Main) {
                    onError(msg)
                }
            }
        }
        return TaskHandle(job)
    }

    fun login(
        username: String,
        password: String,
        onSuccess: (LoginResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.login(LoginRequest(username = username, password = password)) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun verifySession(
        token: String,
        onSuccess: (UserProfile) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getMe(token) },
        onSuccess = onSuccess,
        onError = onError
    )

    /** Registers the session-expired hook; [handler] always runs on the main thread. */
    fun setUnauthorizedHandler(handler: () -> Unit) {
        api.onUnauthorized = {
            scope.launch(Dispatchers.Main) { handler() }
        }
    }

    /** Registers a callback invoked on the main thread whenever silent re-authentication obtains a fresh token. */
    fun setTokenRefreshedHandler(handler: (String, String, String, Boolean) -> Unit) {
        onTokenRefreshed = handler
    }

    fun isAuthExpiredError(errorText: String?): Boolean = DragonClawHelpers.isAuthExpiredError(errorText)

    /**
     * Attempts a single mutex-serialized silent re-login when an active request hits 401.
     * Returns the fresh token if re-authentication succeeded (or if another request already refreshed it).
     */
    suspend fun trySilentReauthenticate(failedToken: String): String? = reauthMutex.withLock {
        val cleanFailed = DragonClawHelpers.stripBearerPrefix(failedToken)
        val savedNow = getSavedToken()
        if (savedNow.isNotBlank() && savedNow != cleanFailed) {
            return@withLock savedNow
        }
        if (!canReauthenticate()) return@withLock null
        val now = currentEpochMillis()
        if (lastSilentReauthAtMs > 0L && (now - lastSilentReauthAtMs) in 0L..15_000L) {
            return@withLock null
        }
        val savedUser = getSavedUsername()
        val savedPass = getSavedPassword()
        val response = runCatching {
            api.login(LoginRequest(username = savedUser, password = savedPass))
        }.getOrNull() ?: return@withLock null
        val newToken = response.token?.trim().orEmpty()
        if (!response.success || newToken.isBlank()) return@withLock null
        lastSilentReauthAtMs = currentEpochMillis()
        val finalUser = response.username?.takeIf { it.isNotBlank() } ?: savedUser
        val finalRole = response.role?.takeIf { it.isNotBlank() } ?: getSavedRole()
        saveSessionAuth(
            token = newToken,
            username = finalUser,
            password = savedPass,
            role = finalRole,
            rememberMe = getRememberMe(),
            autoLogin = getAutoLogin()
        )
        val freshToken = getSavedToken().ifBlank { DragonClawHelpers.stripBearerPrefix(newToken) }
        val isSuper = response.isSuper == true
        onTokenRefreshed?.let { callback ->
            withContext(Dispatchers.Main) {
                callback(freshToken, finalUser, finalRole, isSuper)
            }
        }
        freshToken
    }

    private suspend inline fun <T> withSilentReauth(
        token: String,
        crossinline block: suspend (String) -> T
    ): T {
        return try {
            block(token)
        } catch (e: com.example.newapp.shared.network.ApiHttpException) {
            if (e.statusCode != 401) throw e
            val freshToken = trySilentReauthenticate(token) ?: throw e
            block(freshToken)
        }
    }

    /**
     * Cold-start verification that tells a rejected token apart from a network failure,
     * so being offline never triggers a password re-login or a bounce to the login screen.
     */
    fun restoreSession(
        token: String,
        onResult: (SessionRestoreOutcome, UserProfile?) -> Unit
    ): TaskHandle {
        val job = scope.launch {
            val (outcome, profile) = try {
                SessionRestoreOutcome.VALID to api.getMe(token)
            } catch (ce: CancellationException) {
                throw ce
            } catch (e: com.example.newapp.shared.network.ApiHttpException) {
                val rejected = e.statusCode == 401 || e.statusCode == 403
                (if (rejected) SessionRestoreOutcome.EXPIRED else SessionRestoreOutcome.OFFLINE) to null
            } catch (t: Throwable) {
                SessionRestoreOutcome.OFFLINE to null
            }
            withContext(Dispatchers.Main) {
                onResult(outcome, profile)
            }
        }
        return TaskHandle(job)
    }

    fun fetchPlatformIdentity(
        onSuccess: (PlatformIdentity) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getPlatformIdentity() },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchModels(
        token: String,
        onSuccess: (AiModelsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getModels(token) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchSuggestions(
        token: String,
        limit: Int = 8,
        onSuccess: (AiSuggestionsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getSuggestions(token, limit) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun enhancePrompt(
        token: String,
        text: String,
        language: String,
        modelId: String? = null,
        onSuccess: (EnhancePromptResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.enhancePrompt(token, EnhancePromptRequest(text = text, uiLanguage = language, modelId = modelId)) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun uploadFiles(
        token: String,
        drafts: List<UploadAttachmentDraft>,
        onSuccess: (UploadFilesResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.uploadFiles(token, drafts) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchSessions(
        token: String,
        query: String = "",
        limit: Int = 80,
        onSuccess: (AiSessionsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getSessions(token, query = query, limit = limit) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchConversationPreferences(
        token: String,
        onSuccess: (ConversationListResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getConversationListPreferences(token) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchSessionMessages(
        token: String,
        sessionId: String,
        limit: Int = 50,
        before: String? = null,
        onSuccess: (SessionMessagesResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getSessionMessages(token, sessionId, limit = limit, before = before) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun deleteSession(
        token: String,
        sessionId: String,
        onSuccess: (DeleteSessionResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.deleteSession(token, sessionId) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun streamChat(
        token: String,
        messages: List<ChatHistoryMessageDto>,
        sessionId: String?,
        language: String,
        modelId: String?,
        voiceMode: Boolean = false,
        onEvent: (ChatStreamEvent) -> Unit,
        onComplete: () -> Unit,
        onError: (String) -> Unit
    ): TaskHandle {
        val request = ChatStreamRequest(
            messages = messages.takeLast(12),
            context = "",
            pageTitle = if (language == "en") "Dragon Claw · Mobile" else "Dragon Claw · 移动端",
            pagePath = "/",
            uiLanguage = language,
            sessionId = sessionId?.takeIf { it.isNotBlank() },
            agent = "dragon-claw-home",
            stream = true,
            modelId = modelId?.takeIf { it.isNotBlank() },
            voiceMode = if (voiceMode) true else null,
            supportsApproval = true
        )
        val job = scope.launch {
            val coalescer = StreamCoalescer(this, STREAM_FLUSH_INTERVAL_MS) { evt ->
                withContext(Dispatchers.Main) {
                    onEvent(evt)
                }
            }
            var emittedAnyEvent = false
            try {
                try {
                    api.streamChat(
                        token = token,
                        request = request,
                        suppressUnauthorizedCallback = canReauthenticate()
                    ) { evt ->
                        emittedAnyEvent = true
                        coalescer.offer(evt)
                    }
                } catch (e: com.example.newapp.shared.network.ApiHttpException) {
                    if (e.statusCode == 401 && !emittedAnyEvent) {
                        val freshToken = trySilentReauthenticate(token)
                        if (freshToken != null) {
                            api.streamChat(
                                token = freshToken,
                                request = request,
                                suppressUnauthorizedCallback = false
                            ) { evt ->
                                emittedAnyEvent = true
                                coalescer.offer(evt)
                            }
                        } else {
                            api.notifyUnauthorized()
                            throw e
                        }
                    } else {
                        throw e
                    }
                }
                coalescer.finish()
                withContext(Dispatchers.Main) {
                    onComplete()
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (t: Throwable) {
                runCatching { coalescer.finish() }
                val msg = t.message?.takeIf { it.isNotBlank() } ?: "Stream interrupted"
                withContext(Dispatchers.Main) {
                    onError(msg)
                }
            }
        }
        return TaskHandle(job)
    }

    fun resolveApproval(
        token: String,
        approvalId: String,
        decision: String,
        scope: String? = null,
        approvalUrl: String? = null,
        onSuccess: (ApprovalResolveResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            api.resolveApproval(
                token = token,
                approvalId = approvalId,
                decision = decision,
                scope = scope,
                approvalUrl = approvalUrl
            )
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchToolCatalog(
        token: String,
        onSuccess: (List<PlatformTool>) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            val remote = runCatching { api.getCustomTools(token) }.getOrDefault(emptyList())
            ToolCatalogMerger.merge(remote)
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchAlertSummary(
        token: String,
        onSuccess: (AlertCenterSummary) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getAlertCenterSummary(token) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchAlertEvents(
        token: String,
        filter: String = "all",
        onSuccess: (AlertCenterEventsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getAlertCenterEvents(token, filter) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun markAlertEventsRead(
        token: String,
        ids: List<String>,
        onSuccess: (AlertCenterMutationResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.markAlertEventsRead(token, ids) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun markAllAlertEventsRead(
        token: String,
        onSuccess: (AlertCenterMutationResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.markAllAlertEventsRead(token) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun archiveAlertEvent(
        token: String,
        eventId: String,
        onSuccess: (AlertCenterMutationResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.archiveAlertEvent(token, eventId) },
        onSuccess = onSuccess,
        onError = onError
    )

    // --- Metrics Monitor Bridges ---

    fun fetchMetricsSummary(
        token: String,
        month: Int,
        includeOverall: Boolean = true,
        onSuccess: (SummaryResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getSummary(token, month, includeOverall) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchSnapshots(
        token: String,
        month: Int,
        limit: Int = 20,
        onSuccess: (SnapshotsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getSnapshots(token, month, limit) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchSnapshotDetail(
        token: String,
        snapshotId: String,
        month: Int,
        includeOverall: Boolean = true,
        onSuccess: (SnapshotDetailResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getSnapshotDetail(token, snapshotId, month, includeOverall) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchMetrics(
        token: String,
        month: Int,
        category: String? = null,
        snapshotId: String? = null,
        includeOverall: Boolean = true,
        limit: Int = 2000,
        onSuccess: (MetricsListResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getMetrics(token, month, category, snapshotId, includeOverall, limit) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchFailingMetrics(
        token: String,
        month: Int,
        category: String? = null,
        snapshotId: String? = null,
        limit: Int = 2000,
        onSuccess: (MetricsListResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getFailingMetrics(token, month, category, snapshotId, limit) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchAlerts(
        token: String,
        month: Int,
        onSuccess: (AlertsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getAlerts(token, month) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchTrend(
        token: String,
        metricLabel: String,
        category: String,
        days: Int = 30,
        language: String = "zh",
        onSuccess: (TrendResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            api.getTrend(
                token = token,
                metricLabel = metricLabel,
                category = category,
                days = days,
                lang = if (language == "en") "en-US" else "zh-CN"
            )
        },
        onSuccess = onSuccess,
        onError = onError
    )

    // --- Voice Speech, Skills, Session Lifecycle, Schedules & Tool Nav Sync (P1) ---

    fun transcribeSpeech(
        token: String,
        audioBytes: ByteArray,
        fileName: String = "voice.m4a",
        mimeType: String = "audio/mp4",
        onSuccess: (SpeechRecognitionResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.transcribeSpeech(token, audioBytes, fileName, mimeType) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun synthesizeSpeech(
        token: String,
        text: String,
        language: String = "zh",
        voice: String? = null,
        turnId: String? = null,
        onSuccess: (SynthesizedSpeechAudio) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.synthesizeSpeech(it, text, language, voice, turnId) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchSkills(
        token: String,
        onSuccess: (AgentSkillsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getSkills(token) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun compactSession(
        token: String,
        sessionId: String,
        modelId: String? = null,
        onSuccess: (CompactSessionResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.compactSession(token, sessionId, modelId) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchArchivedSessions(
        token: String,
        query: String = "",
        limit: Int = 40,
        onSuccess: (AiSessionsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getArchivedSessions(token, query, limit) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun archiveSession(
        token: String,
        sessionId: String,
        onSuccess: (ArchiveSessionResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            val res = api.archiveSession(token, sessionId)
            runCatching {
                api.saveConversationListPreference(
                    token,
                    ConversationListSaveRequest(source = "mine", id = sessionId, archived = true)
                )
            }
            res
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun unarchiveSession(
        token: String,
        sessionId: String,
        onSuccess: (ArchiveSessionResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            val res = api.unarchiveSession(token, sessionId)
            runCatching {
                api.saveConversationListPreference(
                    token,
                    ConversationListSaveRequest(source = "mine", id = sessionId, archived = false)
                )
            }
            res
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun pinSession(
        token: String,
        sessionId: String,
        pinned: Boolean,
        onSuccess: (PinSessionResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.pinSession(token, sessionId, pinned) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun setConversationPinned(
        token: String,
        source: String = "mine",
        id: String,
        pinned: Boolean,
        onSuccess: (ConversationListSaveResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            api.saveConversationListPreference(
                token,
                ConversationListSaveRequest(source = source, id = id, pinned = pinned)
            )
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun renameConversation(
        token: String,
        source: String = "mine",
        id: String,
        title: String,
        onSuccess: (ConversationListSaveResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            api.saveConversationListPreference(
                token,
                ConversationListSaveRequest(source = source, id = id, title = title)
            )
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun setConversationHidden(
        token: String,
        source: String,
        id: String,
        hidden: Boolean,
        onSuccess: (ConversationListSaveResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            api.saveConversationListPreference(
                token,
                ConversationListSaveRequest(source = source, id = id, hidden = hidden)
            )
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun setConversationArchived(
        token: String,
        source: String,
        id: String,
        archived: Boolean,
        onSuccess: (ConversationListSaveResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            api.saveConversationListPreference(
                token,
                ConversationListSaveRequest(source = source, id = id, archived = archived)
            )
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun reorderPinnedConversations(
        token: String,
        source: String = "mine",
        order: List<String>,
        onSuccess: (ConversationListSaveResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.reorderPinnedConversations(token, source = source, order = order) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun exportSessionJson(
        token: String,
        sessionId: String,
        onSuccess: (String) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.exportSessionRawJson(token, sessionId) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchSchedules(
        token: String,
        onSuccess: (SchedulesResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getSchedules(token) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun createSchedule(
        token: String,
        text: String,
        sessionId: String = "",
        timezone: String = "",
        modelId: String? = null,
        onSuccess: (ScheduleMutationResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            api.createSchedule(
                token,
                CreateScheduleRequest(
                    text = text,
                    sessionId = sessionId,
                    timezone = timezone,
                    modelId = modelId
                )
            )
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun deleteSchedule(
        token: String,
        scheduleId: String,
        onSuccess: (ScheduleMutationResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.deleteSchedule(token, scheduleId) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchFavoriteNav(
        token: String,
        onSuccess: (NavToolIdsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getFavoriteNav(token) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun saveFavoriteNav(
        token: String,
        ids: List<String>,
        onSuccess: (NavToolIdsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.saveFavoriteNav(token, ids) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchRecentNav(
        token: String,
        onSuccess: (NavToolIdsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getRecentNav(token) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun recordRecentNav(
        token: String,
        toolId: String,
        onSuccess: (NavToolIdsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.recordRecentNav(token, toolId) },
        onSuccess = onSuccess,
        onError = onError
    )

    // --- Desktop Agent Connectors (Codex / Claude Code / Antigravity / WorkBuddy) ---

    fun fetchDesktopAgentSessions(
        token: String,
        query: String = "",
        onSuccess: (DesktopAgentsSessionsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getDesktopAgentSessions(token, query) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchDesktopAgentMessages(
        token: String,
        provider: String,
        sessionId: String,
        passive: Boolean = false,
        limit: Int = 0,
        before: String? = null,
        onSuccess: (DesktopAgentMessagesResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            withSilentReauth(token) { activeToken ->
                api.getDesktopAgentMessages(
                    token = activeToken,
                    provider = provider,
                    sessionId = sessionId,
                    passive = passive,
                    limit = limit.takeIf { it > 0 },
                    before = before
                )
            }
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchDesktopAgentModels(
        token: String,
        provider: String,
        cached: Boolean = false,
        force: Boolean = false,
        onSuccess: (DesktopAgentModelsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.getDesktopAgentModels(token, provider, cached = cached, force = force) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun setDesktopAgentModel(
        token: String,
        provider: String,
        sessionId: String,
        model: String,
        onSuccess: (DesktopAgentSetModelResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.setDesktopAgentModel(token, provider, sessionId, model) },
        onSuccess = onSuccess,
        onError = onError
    )

    fun sendDesktopAgentMessage(
        token: String,
        provider: String,
        sessionId: String,
        text: String,
        requestId: String,
        mode: String? = null,
        model: String? = null,
        draftAction: String? = null,
        onSuccess: (DesktopAgentSendResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            withSilentReauth(token) { activeToken ->
                api.sendDesktopAgentMessage(
                    token = activeToken,
                    provider = provider,
                    sessionId = sessionId,
                    request = DesktopAgentSendRequest(
                        text = text,
                        requestId = requestId,
                        mode = mode,
                        model = model,
                        draftAction = draftAction
                    )
                )
            }
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun cancelDesktopAgentQueuedMessage(
        token: String,
        provider: String,
        sessionId: String,
        requestId: String,
        onSuccess: (DesktopAgentSendResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { api.cancelDesktopAgentQueuedMessage(token, provider, sessionId, requestId) },
        onSuccess = onSuccess,
        onError = onError
    )

    // --- Helpers for Read-Aloud & Device Audio ---

    fun prepareSpeechText(markdown: String, maxLength: Int = 1800): String {
        val cleaned = com.example.newapp.shared.util.MarkdownParser.toSpeechText(markdown).trim()
        return if (cleaned.length <= maxLength) cleaned else cleaned.take(maxLength)
    }

    fun buildVoiceSampleUrl(personId: String, source: String): String {
        val base = getBaseUrl()
        val idSeg = DragonClawHelpers.urlEncodeSegment(personId)
        val srcSeg = DragonClawHelpers.urlEncodeSegment(source)
        return "$base/api/voice-people/$idSeg/sample/$srcSeg"
    }

    fun buildDeviceRecordingUrl(recordingId: String): String {
        val base = getBaseUrl()
        val idSeg = DragonClawHelpers.urlEncodeSegment(recordingId)
        return "$base/api/device-recordings/$idSeg"
    }

    fun saveUpdatedPasswordIfRemembered(newPassword: String) {
        if (getRememberMe() && newPassword.isNotEmpty()) {
            settings.saveSecret(KEY_SAVED_PASSWORD, newPassword)
        }
    }

    // --- Hardware Devices & Pairing ---

    fun fetchDeviceKeys(
        token: String,
        onSuccess: (DeviceKeysResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getDeviceKeys(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun startDevicePairing(
        token: String,
        name: String,
        kind: String = "passport",
        onSuccess: (DevicePairingStartResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.startDevicePairing(it, name, kind) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchDevicePairingStatus(
        token: String,
        onSuccess: (DevicePairingStatusResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getDevicePairingStatus(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun cancelDevicePairing(
        token: String,
        onSuccess: (DevicePairingCancelResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.cancelDevicePairing(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun setDeviceDisabled(
        token: String,
        deviceId: String,
        disabled: Boolean,
        onSuccess: (DeviceDisabledResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.setDeviceDisabled(it, deviceId, disabled) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun sendDeviceTestAlert(
        token: String,
        deviceId: String? = null,
        onSuccess: (DeviceTestAlertResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.sendDeviceTestAlert(it, deviceId) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun revokeDeviceKey(
        token: String,
        deviceId: String,
        onSuccess: (DeviceRevokeResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.revokeDeviceKey(it, deviceId) } },
        onSuccess = onSuccess,
        onError = onError
    )

    // --- Voiceprints & Device Recordings ---

    fun fetchVoicePeople(
        token: String,
        onSuccess: (VoicePeopleOverviewResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getVoicePeople(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun updateVoicePerson(
        token: String,
        personId: String,
        name: String? = null,
        canAsk: Boolean? = null,
        onSuccess: (VoicePeopleOverviewResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.updateVoicePerson(it, personId, name, canAsk) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun deleteVoicePerson(
        token: String,
        personId: String,
        onSuccess: (VoicePeopleOverviewResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.deleteVoicePerson(it, personId) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchDeviceRecordings(
        token: String,
        onSuccess: (DeviceRecordingsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getDeviceRecordings(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun renameRecordingSpeaker(
        token: String,
        recordingId: String,
        from: String,
        to: String,
        index: Int? = null,
        learn: Boolean = false,
        canAsk: Boolean = false,
        onSuccess: (RenameRecordingSpeakerResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            withSilentReauth(token) {
                api.renameRecordingSpeaker(
                    token = it,
                    recordingId = recordingId,
                    request = RenameRecordingSpeakerRequest(
                        from = from,
                        to = to,
                        index = index,
                        learn = learn,
                        canAsk = canAsk
                    )
                )
            }
        },
        onSuccess = onSuccess,
        onError = onError
    )

    // --- Desktop Agent Quotas & Settings ---

    fun fetchDesktopAgentQuotas(
        token: String,
        refresh: Boolean = false,
        onSuccess: (DesktopAgentsQuotaResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getDesktopAgentQuotas(it, refresh) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchDesktopAgentSettings(
        token: String,
        onSuccess: (DesktopAgentSettingsResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getDesktopAgentSettings(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun saveDesktopAgentSettings(
        token: String,
        request: DesktopAgentSettingsUpdateRequest,
        onSuccess: (DesktopAgentSettingsSaveResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.saveDesktopAgentSettings(it, request) } },
        onSuccess = onSuccess,
        onError = onError
    )

    // --- Account & Security ---

    fun changeOwnPassword(
        token: String,
        currentPassword: String,
        newPassword: String,
        onSuccess: (SimpleSuccessResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            withSilentReauth(token) { activeToken ->
                val res = api.changeOwnPassword(activeToken, currentPassword, newPassword)
                saveUpdatedPasswordIfRemembered(newPassword)
                res
            }
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchAuthSecuritySettings(
        token: String,
        onSuccess: (AuthSecuritySettings) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getAuthSecuritySettings(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun saveAuthSecuritySettings(
        token: String,
        request: AuthSecuritySettingsUpdateRequest,
        onSuccess: (AuthSecuritySettings) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.saveAuthSecuritySettings(it, request) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchAuthSecurityLocks(
        token: String,
        onSuccess: (List<AuthSecurityLockItem>) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getAuthSecurityLocks(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun unlockAuthSecurityLock(
        token: String,
        lockKey: String,
        onSuccess: (SimpleSuccessResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.unlockAuthSecurityLock(it, lockKey) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchAuthUsers(
        token: String,
        onSuccess: (List<AuthUserSummary>) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getAuthUsers(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun createAuthUser(
        token: String,
        username: String,
        password: String,
        displayName: String? = null,
        onSuccess: (SimpleSuccessResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = {
            withSilentReauth(token) {
                api.createAuthUser(
                    it,
                    CreateAuthUserRequest(
                        username = username,
                        password = password,
                        displayName = displayName?.takeIf { d -> d.isNotBlank() }
                    )
                )
            }
        },
        onSuccess = onSuccess,
        onError = onError
    )

    fun resetAuthUserPassword(
        token: String,
        username: String,
        password: String,
        onSuccess: (SimpleSuccessResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.resetAuthUserPassword(it, username, password) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun deleteAuthUser(
        token: String,
        username: String,
        purge: Boolean = false,
        onSuccess: (SimpleSuccessResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.deleteAuthUser(it, username, purge) } },
        onSuccess = onSuccess,
        onError = onError
    )

    // --- Global Approval Inbox ---

    fun fetchApprovalInbox(
        token: String,
        onSuccess: (ApprovalInboxResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getApprovalInbox(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    // --- Unified Fish Audio Read-Aloud Voices & Device Favorite Voices ---

    fun fetchReadAloudStatus(
        token: String,
        onSuccess: (ReadAloudStatusResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getReadAloudStatus(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun saveReadAloudVoice(
        token: String,
        voiceId: String,
        onSuccess: (ReadAloudStatusResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.saveReadAloudVoice(it, voiceId) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchDeviceVoices(
        token: String,
        onSuccess: (DeviceVoicesListResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.getDeviceVoices(it) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun findDeviceFavoriteVoice(
        token: String,
        link: String,
        onSuccess: (DeviceFavoriteVoiceItem) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.findDeviceFavoriteVoice(it, link) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun addDeviceFavoriteVoice(
        token: String,
        link: String,
        onSuccess: (DeviceFavoriteVoiceItem) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.addDeviceFavoriteVoice(it, link) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun removeDeviceFavoriteVoice(
        token: String,
        voiceId: String,
        onSuccess: (SimpleSuccessResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync(
        block = { withSilentReauth(token) { api.removeDeviceFavoriteVoice(it, voiceId) } },
        onSuccess = onSuccess,
        onError = onError
    )

    fun fetchApprovalPushSettings(
        token: String,
        onSuccess: (ApprovalPushOverview) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.getApprovalPushSettings(it) } }, onSuccess, onError)

    fun saveApprovalPushSettings(
        token: String,
        settings: ApprovalPushSettings,
        onSuccess: (ApprovalPushSettings) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.saveApprovalPushSettings(it, settings).settings } }, onSuccess, onError)

    fun testApprovalPush(
        token: String,
        settings: ApprovalPushSettings,
        onSuccess: (ApprovalPushTestResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.testApprovalPush(it, settings) } }, onSuccess, onError)

    // --- Recordings & quota history ---

    fun checkRecordingSpeaker(
        token: String,
        recordingId: String,
        name: String,
        onSuccess: (SpeakerCheckResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.checkRecordingSpeaker(it, recordingId, name) } }, onSuccess, onError)

    fun fetchDesktopQuotaHistory(
        token: String,
        provider: String,
        days: Int,
        onSuccess: (QuotaHistoryResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.getDesktopQuotaHistory(it, provider, days) } }, onSuccess, onError)

    // --- AI Models & Providers ---

    fun fetchAiSettings(
        token: String,
        onSuccess: (AiSettingsOverview) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.getAiSettings(it) } }, onSuccess, onError)

    /** Makes [model] of [profile] the one new conversations (or drawings, or videos) use. */
    fun setDefaultAiModel(
        token: String,
        profile: AiProfileItem,
        model: String,
        onSuccess: (AiSettingsOverview) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) {
            if (!profile.locked && model != profile.model) api.saveAiProfile(it, profile.id, AiProfilePatch(model = model))
            api.activateAiProfile(it, profile.id)
        }
    }, onSuccess, onError)

    fun setAiModelEnabled(
        token: String,
        profile: AiProfileItem,
        model: String,
        enabled: Boolean,
        onSuccess: (AiSettingsOverview) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle {
        val others = profile.disabledModels.filter { it != model }
        val patch = AiProfilePatch(disabledModels = if (enabled) others else others + model)
        return runAsync({ withSilentReauth(token) { api.saveAiProfile(it, profile.id, patch) } }, onSuccess, onError)
    }

    fun updateAiApiKey(
        token: String,
        profileId: String,
        apiKey: String,
        onSuccess: (AiSettingsOverview) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) { api.saveAiProfile(it, profileId, AiProfilePatch(apiKey = apiKey.trim())) }
    }, onSuccess, onError)

    fun setAiAutoSwitch(
        token: String,
        enabled: Boolean,
        onSuccess: (AiSettingsOverview) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) { api.saveAiSettings(it, AiProfilePatch(autoSwitchEnabled = enabled)) }
    }, onSuccess, onError)

    /** A failed test arrives in onSuccess with success = false; onError means it could not be run. */
    fun testAiModel(
        token: String,
        profile: AiProfileItem,
        model: String,
        onSuccess: (AiConnectionTestResult) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        api.testAiProfile(token, profile.id, AiConnectionTestRequest(model = model, category = profile.category))
    }, onSuccess, onError)

    // --- Vault ---

    fun fetchVault(
        token: String,
        onSuccess: (VaultOverview) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) {
            coroutineScope {
                val logins = async { api.getVaultLogins(it) }
                val secrets = async { api.getVaultSecrets(it) }
                VaultOverview(logins.await().entries, secrets.await().secrets, logins.await().neverSave)
            }
        }
    }, onSuccess, onError)

    /** Blank [id] adds a login; otherwise a blank [password] keeps the saved one. */
    fun saveVaultLogin(
        token: String,
        id: String,
        url: String,
        username: String,
        password: String,
        label: String,
        onSuccess: () -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) {
            if (id.isBlank()) {
                api.createVaultLogin(it, VaultLoginRequest(url = DragonClawHelpers.normalizeSiteUrl(url), username = username.trim(), password = password, label = label.trim()))
            } else {
                api.updateVaultLogin(it, id, VaultLoginRequest(username = username.trim(), password = password.ifEmpty { null }, label = label.trim()))
            }
        }
    }, { onSuccess() }, onError)

    fun setVaultAutoFill(
        token: String,
        id: String,
        autoFill: Boolean,
        autoSubmit: Boolean,
        onSuccess: () -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) { api.updateVaultLogin(it, id, VaultLoginRequest(autoFill = autoFill, autoSubmit = autoFill && autoSubmit)) }
    }, { onSuccess() }, onError)

    fun deleteVaultLogin(token: String, id: String, onSuccess: () -> Unit, onError: (String) -> Unit): TaskHandle =
        runAsync({ withSilentReauth(token) { api.deleteVaultLogin(it, id) } }, { onSuccess() }, onError)

    fun revealVaultLogin(
        token: String,
        id: String,
        accountPassword: String,
        onSuccess: (String) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.revealVaultLogin(it, id, accountPassword).plainText } }, onSuccess, onError)

    /** Blank [id] adds a secret; otherwise the name stays and a blank [value] keeps the saved one. */
    fun saveVaultSecret(
        token: String,
        id: String,
        name: String,
        value: String,
        category: String,
        label: String,
        onSuccess: () -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) {
            if (id.isBlank()) {
                api.createVaultSecret(it, VaultSecretRequest(name = name.trim(), value = value, category = category, label = label.trim()))
            } else {
                api.updateVaultSecret(it, id, VaultSecretRequest(value = value.ifEmpty { null }, category = category, label = label.trim()))
            }
        }
    }, { onSuccess() }, onError)

    fun deleteVaultSecret(token: String, id: String, onSuccess: () -> Unit, onError: (String) -> Unit): TaskHandle =
        runAsync({ withSilentReauth(token) { api.deleteVaultSecret(it, id) } }, { onSuccess() }, onError)

    fun revealVaultSecret(
        token: String,
        id: String,
        accountPassword: String,
        onSuccess: (String) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.revealVaultSecret(it, id, accountPassword).plainText } }, onSuccess, onError)

    /** Lets the browser offer to save logins on this site again. */
    fun allowVaultSite(token: String, origin: String, onSuccess: () -> Unit, onError: (String) -> Unit): TaskHandle =
        runAsync({ withSilentReauth(token) { api.setVaultNeverSave(it, origin, false) } }, { onSuccess() }, onError)

    // --- Agent tools, Skills & MCP ---

    fun fetchAgentToolCatalog(
        token: String,
        onSuccess: (AgentToolCatalog) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.getAgentToolCatalog(it) } }, onSuccess, onError)

    /** [scope] is "group" or "tool". */
    fun setAgentToolAccess(
        token: String,
        scope: String,
        id: String,
        enabled: Boolean,
        onSuccess: () -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) { api.setAgentToolAccess(it, AgentToolAccessRequest(scope, id, enabled)) }
    }, { onSuccess() }, onError)

    fun fetchMcpServers(
        token: String,
        onSuccess: (McpServersResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.getMcpServers(it) } }, onSuccess, onError)

    fun setMcpServerEnabled(
        token: String,
        id: String,
        enabled: Boolean,
        onSuccess: (McpServerItem) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.setMcpServerEnabled(it, id, enabled).server } }, onSuccess, onError)

    fun testMcpServer(
        token: String,
        id: String,
        onSuccess: (McpServerItem) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.testMcpServer(it, id).server } }, onSuccess, onError)

    /** Skills of this account including the ones turned off. */
    fun fetchManagedSkills(
        token: String,
        onSuccess: (List<ManagedSkillItem>) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.getManagedSkills(it).items } }, onSuccess, onError)

    fun setSkillEnabled(
        token: String,
        id: String,
        enabled: Boolean,
        onSuccess: () -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.setSkillEnabled(it, id, enabled) } }, { onSuccess() }, onError)

    // --- Channels ---

    fun fetchChannelStatus(
        token: String,
        channel: String,
        onSuccess: (ChannelStatusItem) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.getChannelStatus(it, channel) } }, onSuccess, onError)

    fun setChannelEnabled(
        token: String,
        channel: String,
        enabled: Boolean,
        onSuccess: (ChannelStatusItem) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) {
            api.setChannelEnabled(it, channel, enabled)
            api.getChannelStatus(it, channel)
        }
    }, onSuccess, onError)

    fun restartChannel(
        token: String,
        channel: String,
        onSuccess: (ChannelStatusItem) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) {
            api.restartChannel(it, channel)
            api.getChannelStatus(it, channel)
        }
    }, onSuccess, onError)

    fun testChannel(
        token: String,
        channel: String,
        onSuccess: (ChannelTestResponse) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({ withSilentReauth(token) { api.testChannel(it, channel) } }, onSuccess, onError)

    fun fetchChannelTargets(
        token: String,
        channel: String,
        kind: String,
        query: String,
        pushableOnly: Boolean,
        onSuccess: (List<ChannelTargetItem>) -> Unit,
        onError: (String) -> Unit
    ): TaskHandle = runAsync({
        withSilentReauth(token) { api.getChannelTargets(it, channel, kind, query, pushableOnly).items }
    }, onSuccess, onError)

    companion object {
        /** UI refresh budget while streaming: ~20 fps instead of one full re-render per token. */
        private const val STREAM_FLUSH_INTERVAL_MS = 50L
        private const val DEFAULT_BASE_URL = "https://cs.fanxiaolong.uk"
        private const val KEY_BASE_URL = "api_base_url"
        private const val KEY_LANGUAGE = "app_language"
        private const val KEY_THEME = "app_theme"
        private const val KEY_REMEMBER_ME = "remember_me"
        private const val KEY_AUTO_LOGIN = "auto_login"
        private const val KEY_USERNAME = "saved_username"
        private const val KEY_SAVED_PASSWORD = "saved_password"
        private const val KEY_TOKEN = "auth_token"
        private const val KEY_ROLE = "user_role"
        private const val KEY_SELECTED_MODEL = "selected_model_id"
        private const val KEY_PINNED_COLLAPSED = "pinned_sessions_collapsed"
        private const val KEY_SHARED_COLLAPSED = "shared_sessions_collapsed"
    }
}

/**
 * Merges bursts of DELTA / THINKING tokens into one event per [intervalMs] so the UI rebuilds
 * (and re-parses Markdown) at a bounded rate. Other events are delivered immediately and in order.
 */
internal class StreamCoalescer(
    private val scope: CoroutineScope,
    private val intervalMs: Long,
    private val deliver: suspend (ChatStreamEvent) -> Unit
) {
    private val mutex = Mutex()
    private val buffer = StringBuilder()
    private var pendingType: StreamEventType? = null
    private var pendingSessionId: String? = null
    private var lastFlushAtMs = 0L
    private var timer: Job? = null

    suspend fun offer(event: ChatStreamEvent) = mutex.withLock {
        val mergeable = event.type == StreamEventType.DELTA || event.type == StreamEventType.THINKING
        if (!mergeable) {
            flushLocked()
            deliver(event)
            return@withLock
        }
        if (pendingType != null && pendingType != event.type) flushLocked()
        pendingType = event.type
        buffer.append(event.text.orEmpty())
        if (!event.sessionId.isNullOrBlank()) pendingSessionId = event.sessionId

        val elapsed = currentEpochMillis() - lastFlushAtMs
        if (elapsed >= intervalMs) {
            flushLocked()
        } else if (timer == null) {
            timer = scope.launch {
                delay(intervalMs - elapsed)
                mutex.withLock {
                    timer = null
                    flushLocked()
                }
            }
        }
    }

    suspend fun finish() = mutex.withLock {
        timer?.cancel()
        timer = null
        flushLocked()
    }

    private suspend fun flushLocked() {
        val type = pendingType ?: return
        val text = buffer.toString()
        val sessionId = pendingSessionId
        buffer.clear()
        pendingType = null
        pendingSessionId = null
        lastFlushAtMs = currentEpochMillis()
        if (text.isNotEmpty() || sessionId != null) {
            deliver(ChatStreamEvent(type = type, sessionId = sessionId, text = text))
        }
    }
}
