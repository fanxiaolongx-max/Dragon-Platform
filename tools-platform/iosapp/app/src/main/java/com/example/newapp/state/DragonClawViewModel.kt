package com.example.newapp.state

import android.content.ContentResolver
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.newapp.services.AudioSpeechRecorder
import com.example.newapp.shared.SettingsManager
import com.example.newapp.shared.data.DragonClawSdk
import com.example.newapp.shared.data.SessionCacheDecision
import com.example.newapp.shared.data.SessionRestoreOutcome
import com.example.newapp.shared.data.TaskHandle
import com.example.newapp.shared.model.*
import com.example.newapp.shared.network.DragonClawApiClient
import com.example.newapp.shared.util.DragonClawHelpers
import com.example.newapp.shared.util.MarkdownParser
import com.example.newapp.shared.util.StreamingSpeechSegmenter
import com.example.newapp.shared.util.VoicePersonaCatalog
import com.example.newapp.ui.theme.tr
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume
import java.io.File
import java.io.FileOutputStream
import java.util.Locale
import java.util.UUID

enum class AppWorkMode {
    CHAT,
    TOOLS
}

data class DesktopDraftConflictState(
    val sessionKey: String,
    val provider: String,
    val sessionId: String,
    val pendingText: String,
    val draft: DesktopDraftInfo,
    val message: String
) {
    val isSameSession: Boolean
        get() = draft.sessionId.isNotBlank() && (draft.sessionId == sessionId || sessionId.endsWith(draft.sessionId))

    val appDisplayName: String
        get() = when ((draft.provider.ifBlank { provider }).lowercase()) {
            "claudecode" -> "Claude"
            "codex" -> "Codex"
            "workbuddy" -> "WorkBuddy"
            else -> "Antigravity"
        }
}

enum class VoiceChatPhase {
    IDLE,
    LISTENING,
    TRANSCRIBING,
    THINKING,
    SPEAKING,
    PAUSED
}

enum class VoiceAudioRoute {
    SPEAKER,
    EARPIECE,
    MUTED;

    fun next(): VoiceAudioRoute = when (this) {
        SPEAKER -> EARPIECE
        EARPIECE -> MUTED
        MUTED -> SPEAKER
    }
}

sealed interface MetricsRoute {
    data object Dashboard : MetricsRoute
    data class SnapshotDetail(val snapshotId: String, val month: Int) : MetricsRoute
    data class MetricsList(
        val title: String,
        val filterType: String,
        val month: Int,
        val snapshotId: String?,
        val category: String?
    ) : MetricsRoute
    data class Alerts(val month: Int) : MetricsRoute
    data class Trend(val metricLabel: String, val category: String) : MetricsRoute
    data class Search(val month: Int) : MetricsRoute
}

class DragonClawViewModel : ViewModel() {
    private val settings = SettingsManager()
    val sdk = DragonClawSdk(settings = settings, api = DragonClawApiClient(settings))

    var baseUrl by mutableStateOf(sdk.getBaseUrl())
        private set
    var language by mutableStateOf(sdk.getLanguage())
        private set
    var themeMode by mutableStateOf(sdk.getThemeMode())
        private set
    var rememberMe by mutableStateOf(sdk.getRememberMe())
        private set
    var autoLogin by mutableStateOf(sdk.getAutoLogin())
        private set

    val isDark: Boolean get() = themeMode == "dark"

    var token by mutableStateOf("")
        private set
    var username by mutableStateOf(sdk.getSavedUsername())
        private set
    var role by mutableStateOf("user")
        private set
    var tenantId by mutableStateOf("default")
        private set
    var isSuper by mutableStateOf(false)
        private set
    var isAuthenticated by mutableStateOf(false)
        private set
    var isAuthenticating by mutableStateOf(false)
        private set
    var loginError by mutableStateOf<String?>(null)

    var identity by mutableStateOf(PlatformIdentity())
        private set
    val appVersion: String = sdk.getAppVersion()
    val appUpdate = com.example.newapp.services.AppUpdateController(settings, viewModelScope)

    var workMode by mutableStateOf(AppWorkMode.CHAT)
    var alertUnreadCount by mutableIntStateOf(0)
        private set

    // Chat State
    var models by mutableStateOf<List<AiModelInfo>>(emptyList())
        private set
    var selectedModelId by mutableStateOf(sdk.getSelectedModelId())
        private set
    var selectedVoicePersona by mutableStateOf(sdk.getVoicePersonaId())
        private set
    var suggestions by mutableStateOf<List<AiSuggestion>>(emptyList())
        private set
    var sessions by mutableStateOf<List<AiSessionSummary>>(emptyList())
        private set
    var desktopAgentSessions by mutableStateOf<List<DesktopAgentSessionSummary>>(emptyList())
        private set
    var conversationPreferences by mutableStateOf<List<ConversationListPreferenceItem>>(emptyList())
        private set
    private var rawAiSessions: List<AiSessionSummary> = emptyList()
    private var rawCachedAiSessions: List<AiSessionSummary> = emptyList()
    private var rawDesktopAgentSessions: List<DesktopAgentSessionSummary> = emptyList()
    private var rawArchivedSessions: List<AiSessionSummary> = emptyList()
    var sessionGroups by mutableStateOf<List<SessionGroup>>(emptyList())
        private set
    var unifiedSessionGroups by mutableStateOf<List<UnifiedSessionGroup>>(emptyList())
        private set
    var sessionSearchQuery by mutableStateOf("")
    var isPinnedCollapsed by mutableStateOf(sdk.isPinnedSessionsCollapsed())
        private set
    var currentSessionId by mutableStateOf<String?>(null)
        private set
    /** 共享对话：分类、邀请、共享面板与同步（SharedConversationsController.kt） */
    val sharing by lazy { SharedConversationsController(this, viewModelScope) }
    var activeDesktopSession by mutableStateOf<DesktopAgentSessionSummary?>(null)
        private set
    var activeDesktopCanSend by mutableStateOf(false)
        private set
    var activeDesktopCanSteer by mutableStateOf(false)
        private set
    var activeDesktopBusy by mutableStateOf(false)
        private set
    var activeDesktopReason by mutableStateOf<String?>(null)
        private set
    var activeDesktopSelectedModel by mutableStateOf("")
        private set
    var desktopModelsByProvider by mutableStateOf<Map<String, List<DesktopAgentModelItem>>>(emptyMap())
        private set
    var desktopModelsLoading by mutableStateOf(false)
        private set
    var desktopModelsError by mutableStateOf<String?>(null)
        private set
    var desktopQueue by mutableStateOf<List<DesktopAgentQueuedItem>>(emptyList())
        private set
    var desktopBusyMode by mutableStateOf("queue")
    var regularQueue by mutableStateOf<List<QueuedChatPrompt>>(emptyList())
        private set
    var hasMoreOlderMessages by mutableStateOf(false)
        private set
    var isLoadingOlderMessages by mutableStateOf(false)
        private set
    var chatOpenScrollGeneration by mutableIntStateOf(0)
        private set
    val currentSidebarSelectionKey: String?
        get() = activeDesktopSession?.stableKey ?: currentSessionId?.let { "ai:$it" }

    private var sessionLoadJob: Job? = null
    private var olderLoadJob: Job? = null
    private var desktopPollJob: Job? = null
    private var regularBeforeCursor: String? = null
    private var desktopBeforeCursor: String? = null
    private var desktopLoadedRawItems: List<DesktopAgentMessageItem> = emptyList()
    private var lastSessionsSyncedAtMs: Long = 0L
    private val historyPageSize = 25
    private val uiCatalogProviders = setOf("claudecode", "antigravity")
    var messages by mutableStateOf<List<ChatMessage>>(emptyList())
        private set
    var composerText by mutableStateOf("")
    var isStreaming by mutableStateOf(false)
        private set
    var isEnhancingPrompt by mutableStateOf(false)
        private set
    var isUploadingFiles by mutableStateOf(false)
        private set
    var isLoadingSessionMessages by mutableStateOf(false)
        private set
    var pendingAttachments by mutableStateOf<List<UploadedFileInfo>>(emptyList())
        private set
    var chatErrorBanner by mutableStateOf<String?>(null)
    var chatStatusBanner by mutableStateOf<String?>(null)
    var desktopDraftConflict by mutableStateOf<DesktopDraftConflictState?>(null)
    var lostDesktopDraftText by mutableStateOf<String?>(null)
    var expandedUserMessageIds by mutableStateOf<Set<String>>(emptySet())
        private set

    // Voice Recording & Waveform State
    var isRecordingVoice by mutableStateOf(false)
        private set
    var isTranscribingVoice by mutableStateOf(false)
        private set
    var voiceWaveformSamples by mutableStateOf(List(AudioSpeechRecorder.BAR_COUNT) { 0.14f })
        private set
    var voiceElapsedSeconds by mutableIntStateOf(0)
        private set

    // Live Hands-Free AI Voice Conversation State
    var isVoiceChatActive by mutableStateOf(false)
        private set
    var voiceChatPhase by mutableStateOf(VoiceChatPhase.IDLE)
        private set
    var voiceAudioRoute by mutableStateOf(VoiceAudioRoute.SPEAKER)
        private set
    var hasExternalVoiceHeadset by mutableStateOf(false)
        private set
    val isVoiceChatSpeechMuted: Boolean
        get() = voiceAudioRoute == VoiceAudioRoute.MUTED
    var voiceChatAudioLevel by mutableFloatStateOf(0.14f)
        private set
    var voiceChatHasSpeech by mutableStateOf(false)
        private set
    var voiceChatUserTranscript by mutableStateOf("")
        private set
    var voiceChatAssistantTranscript by mutableStateOf("")
        private set
    var voiceChatErrorText by mutableStateOf<String?>(null)
        private set
    var voiceChatModelLabel by mutableStateOf("")
        private set

    // Alert Center Drawer Modal State
    var alertSummary by mutableStateOf<AlertCenterSummary?>(null)
        private set
    var alertEvents by mutableStateOf<List<AlertCenterEvent>>(emptyList())
        private set
    var alertFilter by mutableStateOf("all")
        private set
    var isLoadingAlertEvents by mutableStateOf(false)
        private set
    var alertError by mutableStateOf<String?>(null)
        private set

    // Skills, Archived Sessions, Schedules & Tool Nav Sync (P1)
    var skills by mutableStateOf<List<AgentSkillItem>>(emptyList())
        private set
    var showArchivedSessions by mutableStateOf(false)
    var archivedSessions by mutableStateOf<List<AiSessionSummary>>(emptyList())
        private set
    var schedules by mutableStateOf<List<DragonClawScheduleItem>>(emptyList())
        private set
    var isLoadingSchedules by mutableStateOf(false)
        private set
    var isCompactingContext by mutableStateOf(false)
        private set
    var exportedSessionJson by mutableStateOf<String?>(null)

    // Tool Hub & Metrics Navigation
    var tools by mutableStateOf(ToolCatalogMerger.merge(emptyList()))
        private set
    var favoriteToolIds by mutableStateOf<List<String>>(emptyList())
        private set
    var recentToolIds by mutableStateOf<List<String>>(emptyList())
        private set
    var toolSearchQuery by mutableStateOf("")
    var selectedToolCategoryKey by mutableStateOf("ALL")
    val toolsGridState = LazyGridState()
    val toolsCategoryScrollState = ScrollState(0)
    var activeWebTool by mutableStateOf<PlatformTool?>(null)
    var showNativeMetrics by mutableStateOf(false)
    var metricsBackStack by mutableStateOf<List<MetricsRoute>>(listOf(MetricsRoute.Dashboard))

    // Single-message Fish Audio Read-Aloud State
    var readAloudVoices by mutableStateOf<List<FishReadAloudVoice>>(emptyList())
        private set
    var isReadAloudEnabled by mutableStateOf(false)
        private set
    var speakingMessageId by mutableStateOf<String?>(null)
        private set
    var loadingSpeechMessageId by mutableStateOf<String?>(null)
        private set
    private var messageSpeechHandle: TaskHandle? = null
    private var messageSpeechPlayer: MediaPlayer? = null
    private var messageSpeechTempFile: File? = null

    // Global Approval Inbox State
    var approvalInboxItems by mutableStateOf<List<ApprovalInboxItem>>(emptyList())
        private set
    var approvalInboxCanApprove by mutableStateOf(false)
        private set
    var isLoadingApprovalInbox by mutableStateOf(false)
        private set
    var approvalInboxError by mutableStateOf<String?>(null)
        private set
    var resolvingInboxApprovalIds by mutableStateOf<Set<String>>(emptySet())
        private set

    // Metrics Cache
    var currentMonth by mutableIntStateOf(sdk.getCurrentMonth())
    val summaryByMonth = mutableStateMapOf<Int, SummaryResponse>()
    val snapshotsByMonth = mutableStateMapOf<Int, List<Snapshot>>()
    val metricsLoadingMonths = mutableStateMapOf<Int, Boolean>()
    val metricsErrorByMonth = mutableStateMapOf<Int, String?>()

    private sealed interface VoiceSynthesizedChunk {
        data class CloudAudio(val audio: SynthesizedSpeechAudio, val fallbackText: String) : VoiceSynthesizedChunk
        data class LocalFallback(val text: String) : VoiceSynthesizedChunk
    }

    private var activeStreamHandle: TaskHandle? = null
    private var speechRecorder: AudioSpeechRecorder? = null
    private var ttsEngine: TextToSpeech? = null
    private var ttsReady = false
    private var voiceMediaPlayer: MediaPlayer? = null
    private var voiceCueTrack: AudioTrack? = null
    private var voiceSpeechJob: Job? = null
    private var voicePlaybackLoopJob: Job? = null
    private var voiceAudioTempFile: File? = null
    private var voiceResumeJob: Job? = null
    private var voiceAppContext: Context? = null
    private var voiceTurnCompletion: ((String) -> Unit)? = null
    private var voiceTurnClauseHandler: ((String) -> Unit)? = null
    private var voiceSpeechSegmenter: StreamingSpeechSegmenter? = null
    private var activeVoiceTurnId: String = ""
    private var voiceNextChunkIndex = 0
    private var voiceAllChunksEnqueued = false
    private val voiceDeferredChunks = mutableMapOf<Int, Deferred<VoiceSynthesizedChunk>>()
    private var ttsCompletionContinuation: CancellableContinuation<Unit>? = null

    private fun clearVoiceTurnCallbacks() {
        voiceTurnCompletion = null
        voiceTurnClauseHandler = null
        voiceSpeechSegmenter = null
    }

    private fun resetVoiceTurnPipeline(turnId: String = "") {
        voicePlaybackLoopJob?.cancel()
        voicePlaybackLoopJob = null
        voiceDeferredChunks.values.forEach { it.cancel() }
        voiceDeferredChunks.clear()
        activeVoiceTurnId = turnId
        voiceNextChunkIndex = 0
        voiceAllChunksEnqueued = false
        ttsCompletionContinuation?.let { cont ->
            ttsCompletionContinuation = null
            if (cont.isActive) cont.cancel()
        }
    }

    private fun stopAllVoicePlayback() {
        resetVoiceTurnPipeline()
        voiceSpeechJob?.cancel()
        voiceSpeechJob = null
        runCatching { voiceMediaPlayer?.stop() }
        runCatching { voiceMediaPlayer?.release() }
        voiceMediaPlayer = null
        runCatching { voiceAudioTempFile?.delete() }
        voiceAudioTempFile = null
        ttsEngine?.stop()
        voiceChatModelLabel = ""
    }

    override fun onCleared() {
        voiceResumeJob?.cancel()
        stopAllVoicePlayback()
        stopSpeakingMessage()
        runCatching { voiceCueTrack?.stop() }
        runCatching { voiceCueTrack?.release() }
        voiceCueTrack = null
        voiceAppContext?.let { resetVoiceAudioRoute(it) }
        ttsEngine?.shutdown()
        ttsEngine = null
        speechRecorder?.cancel()
        speechRecorder = null
        super.onCleared()
    }

    init {
        sdk.setUnauthorizedHandler { handleUnauthorized() }
        sdk.setTokenRefreshedHandler { newToken, newUser, newRole, newIsSuper ->
            lastReauthAtMs = System.currentTimeMillis()
            token = newToken
            if (newUser.isNotBlank()) username = newUser
            if (newRole.isNotBlank()) role = newRole
            isSuper = newIsSuper
            if (sdk.isAuthExpiredError(chatErrorBanner)) {
                chatErrorBanner = null
            }
        }
        loadPlatformIdentity()
        restoreSessionIfPossible()
    }

    val activeModelDisplayName: String
        get() {
            val desktop = activeDesktopSession
            if (desktop != null) {
                val chosen = activeDesktopSelectedModel.trim()
                if (chosen.isNotEmpty()) {
                    desktopModelsByProvider[desktop.provider]
                        ?.firstOrNull { it.id == chosen }
                        ?.let { return it.name }
                    return chosen
                }
                return tr(language, "默认模型", "Default")
            }
            if (selectedModelId.isNotBlank()) {
                models.firstOrNull { it.id == selectedModelId }?.let { return it.name }
            }
            return models.firstOrNull()?.name ?: tr(language, "默认模型", "Default")
        }

    val filteredTools: List<PlatformTool>
        get() {
            val q = toolSearchQuery.trim().lowercase()
            if (q.isEmpty()) return tools
            return tools.filter {
                it.titleZh.lowercase().contains(q) ||
                    it.titleEn.lowercase().contains(q) ||
                    it.descZh.lowercase().contains(q) ||
                    it.descEn.lowercase().contains(q) ||
                    it.routePath.lowercase().contains(q)
            }
        }

    fun toggleTheme() {
        themeMode = if (themeMode == "dark") "light" else "dark"
        sdk.saveThemeMode(themeMode)
    }

    fun toggleLanguage() {
        language = if (language == "zh") "en" else "zh"
        sdk.saveLanguage(language)
        regroupSessions()
    }

    fun updateServerBaseUrl(newUrl: String) {
        sdk.saveBaseUrl(newUrl)
        baseUrl = sdk.getBaseUrl()
        loadPlatformIdentity()
    }

    fun selectModel(modelId: String) {
        selectedModelId = modelId
        sdk.saveSelectedModelId(modelId)
    }

    val selectedVoiceDisplayName: String
        get() {
            val hit = readAloudVoices.firstOrNull { it.id.equals(selectedVoicePersona, ignoreCase = true) }
            if (hit != null) return hit.localizedName(language)
            return VoicePersonaCatalog.optionFor(selectedVoicePersona).id
        }

    fun updateVoicePersona(voiceId: String) {
        val normalized = VoicePersonaCatalog.normalizeVoiceId(voiceId)
        selectedVoicePersona = normalized
        sdk.saveVoicePersonaId(normalized)
        if (token.isBlank()) return
        sdk.saveReadAloudVoice(
            token = token,
            voiceId = normalized,
            onSuccess = { res ->
                readAloudVoices = res.voices
                isReadAloudEnabled = res.enabled
                if (res.selectedVoiceId.isNotBlank()) {
                    selectedVoicePersona = res.selectedVoiceId
                    sdk.saveVoicePersonaId(res.selectedVoiceId)
                }
            },
            onError = {}
        )
    }

    fun loadReadAloudVoices() {
        if (token.isBlank()) return
        sdk.fetchReadAloudStatus(
            token = token,
            onSuccess = { res ->
                readAloudVoices = res.voices
                isReadAloudEnabled = res.enabled
                if (res.selectedVoiceId.isNotBlank() && res.voices.any { it.id == res.selectedVoiceId }) {
                    selectedVoicePersona = res.selectedVoiceId
                    sdk.saveVoicePersonaId(res.selectedVoiceId)
                }
            },
            onError = {}
        )
    }

    fun loadDesktopModels(provider: String, forceLive: Boolean = false, pickerOpen: Boolean = false) {
        val cleanProvider = provider.trim().lowercase()
        if (cleanProvider.isEmpty() || token.isBlank()) return
        val cachedOnly = cleanProvider in uiCatalogProviders && !forceLive && !pickerOpen
        desktopModelsLoading = true
        desktopModelsError = null
        viewModelScope.launch {
            runCatching {
                sdk.api.getDesktopAgentModels(
                    token = token,
                    provider = cleanProvider,
                    cached = cachedOnly,
                    force = forceLive
                )
            }
                .onSuccess { res ->
                    desktopModelsLoading = false
                    desktopModelsByProvider = desktopModelsByProvider + (cleanProvider to res.models)
                }
                .onFailure { err ->
                    desktopModelsLoading = false
                    if (!cachedOnly || desktopModelsByProvider[cleanProvider].isNullOrEmpty()) {
                        desktopModelsError = err.message
                    }
                }
        }
    }

    fun prepareActiveModelPicker() {
        val desktop = activeDesktopSession ?: return
        if (!desktopModelsLoading) {
            loadDesktopModels(desktop.provider, pickerOpen = true)
        }
    }

    fun selectActiveModel(modelId: String) {
        val desktop = activeDesktopSession
        if (desktop == null) {
            selectModel(modelId)
            return
        }
        val cleanModel = modelId.trim()
        val prev = activeDesktopSelectedModel
        activeDesktopSelectedModel = cleanModel
        desktopModelsError = null
        viewModelScope.launch {
            runCatching { sdk.api.setDesktopAgentModel(token, desktop.provider, desktop.id, cleanModel) }
                .onSuccess { res ->
                    if (activeDesktopSession?.stableKey == desktop.stableKey) {
                        activeDesktopSelectedModel = res.selectedModel.orEmpty()
                    }
                }
                .onFailure { err ->
                    if (activeDesktopSession?.stableKey == desktop.stableKey) {
                        activeDesktopSelectedModel = prev
                        chatErrorBanner = err.message
                    }
                }
        }
    }

    fun loadPlatformIdentity() {
        viewModelScope.launch {
            runCatching { sdk.api.getPlatformIdentity() }
                .onSuccess { identity = it }
        }
    }

    private fun restoreSessionIfPossible() {
        val savedToken = sdk.getSavedToken()
        val savedUser = sdk.getSavedUsername()
        if (savedToken.isBlank() || !autoLogin) return
        isAuthenticating = true
        sdk.restoreSession(savedToken) { outcome, profile ->
            isAuthenticating = false
            when (outcome) {
                SessionRestoreOutcome.VALID, SessionRestoreOutcome.OFFLINE -> {
                    // Offline: trust the saved session; a later 401 goes through handleUnauthorized().
                    token = savedToken
                    username = profile?.username?.ifBlank { savedUser } ?: savedUser
                    role = profile?.role ?: sdk.getSavedRole()
                    tenantId = profile?.tenantId?.takeIf { it.isNotBlank() }
                        ?: profile?.homeTenantId?.takeIf { it.isNotBlank() }
                        ?: "default"
                    isSuper = profile?.isSuper == true
                    isAuthenticated = true
                    needsWorkspaceRefresh = outcome == SessionRestoreOutcome.OFFLINE
                    bootstrapWorkspace()
                }
                SessionRestoreOutcome.EXPIRED -> {
                    if (sdk.canReauthenticate()) {
                        performLogin(savedUser, sdk.getSavedPassword(), rememberMe, true)
                    } else {
                        sdk.clearSessionAuth(keepUsername = rememberMe)
                        loginError = tr(language, "登录已过期，请重新登录", "Session expired. Please sign in again.")
                    }
                }
            }
        }
    }

    // --- Session expiry & app lifecycle ---

    private var needsWorkspaceRefresh = false
    private var reauthInFlight = false
    private var lastReauthAtMs = 0L
    private var appInForeground = true

    /** Called (via the API client) whenever an authenticated request comes back 401. */
    private fun handleUnauthorized() {
        if (!isAuthenticated || reauthInFlight) return
        val latestSaved = sdk.getSavedToken()
        if (latestSaved.isNotBlank() && latestSaved != token) {
            token = latestSaved
            lastReauthAtMs = System.currentTimeMillis()
            if (sdk.isAuthExpiredError(chatErrorBanner)) {
                chatErrorBanner = null
            }
            return
        }
        // A 401 right after a fresh login is a permission problem, not an expired token: don't loop.
        if (System.currentTimeMillis() - lastReauthAtMs < 60_000L) return
        if (!sdk.canReauthenticate()) {
            expireSession()
            return
        }
        reauthInFlight = true
        viewModelScope.launch {
            val result = runCatching {
                sdk.api.login(LoginRequest(sdk.getSavedUsername(), sdk.getSavedPassword()))
            }
            reauthInFlight = false
            val res = result.getOrNull() ?: return@launch // network failure: keep the session, retry on next 401
            val newToken = res.token.orEmpty()
            if (res.success && newToken.isNotBlank()) {
                lastReauthAtMs = System.currentTimeMillis()
                sdk.saveSessionAuth(
                    token = newToken,
                    username = res.username ?: username,
                    password = sdk.getSavedPassword(),
                    role = res.role ?: role,
                    rememberMe = rememberMe,
                    autoLogin = autoLogin
                )
                token = sdk.getSavedToken()
                if (res.isSuper != null) isSuper = res.isSuper == true
                if (sdk.isAuthExpiredError(chatErrorBanner)) {
                    chatErrorBanner = null
                }
                bootstrapWorkspace()
            } else {
                expireSession()
            }
        }
    }

    private fun expireSession() {
        logout()
        loginError = tr(language, "登录已过期，请重新登录", "Session expired. Please sign in again.")
    }

    fun onAppForeground() {
        appUpdate.onForeground() // also on a cold start, when the app already counts as visible
        if (appInForeground) return
        appInForeground = true
        if (!isAuthenticated) return
        loadAlertSummary()
        sharing.refreshAll()
        if (needsWorkspaceRefresh || sessions.isEmpty()) {
            needsWorkspaceRefresh = false
            bootstrapWorkspace()
        } else if (!isStreaming) {
            loadSessions()
        }
    }

    fun onAppBackground() {
        appInForeground = false
    }

    fun isAppInForeground(): Boolean = appInForeground

    /** 接受邀请 / 打开链接后进入共享对话：列表里还没有时用最小摘要打开，并刷新列表 */
    fun openSharedSession(sessionId: String, title: String) {
        val summary = sessions.firstOrNull { it.id == sessionId } ?: AiSessionSummary(id = sessionId, title = title)
        openSession(summary, forceRefresh = true)
        loadSessions()
    }

    /** 共享对话里其他成员的新消息：取最新一页，把还没显示的接在后面（正在回复时先不接，下次同步再试） */
    suspend fun appendSharedMessages(sessionId: String): Boolean {
        if (currentSessionId != sessionId || activeDesktopSession != null || isStreaming || isLoadingSessionMessages) return false
        val res = runCatching { sdk.api.getSessionMessages(token, sessionId, limit = historyPageSize) }.getOrNull() ?: return false
        if (currentSessionId != sessionId || isStreaming) return false
        val shown = messages.mapTo(HashSet()) { it.id }
        val fresh = sdk.mapHistoryMessages(res.items).filter { it.sharedAuthor != null && it.id !in shown }
        if (fresh.isNotEmpty()) messages = messages + fresh
        return true
    }

    fun performLogin(
        userInput: String,
        passwordInput: String,
        remember: Boolean,
        auto: Boolean
    ) {
        val cleanUser = userInput.trim()
        if (cleanUser.isEmpty() || passwordInput.isEmpty()) {
            loginError = tr(language, "请输入账号和密码", "Please enter username and password")
            return
        }
        isAuthenticating = true
        loginError = null
        viewModelScope.launch {
            runCatching { sdk.api.login(LoginRequest(cleanUser, passwordInput)) }
                .onSuccess { res ->
                    isAuthenticating = false
                    val newToken = res.token.orEmpty()
                    if (res.success && newToken.isNotBlank()) {
                        val finalUser = res.username ?: cleanUser
                        val finalRole = res.role ?: "user"
                        rememberMe = remember
                        autoLogin = auto
                        sdk.saveSessionAuth(
                            token = newToken,
                            username = finalUser,
                            password = passwordInput,
                            role = finalRole,
                            rememberMe = remember,
                            autoLogin = auto
                        )
                        token = sdk.getSavedToken().ifBlank { newToken }
                        username = finalUser
                        role = finalRole
                        tenantId = res.tenantId?.takeIf { it.isNotBlank() } ?: "default"
                        isSuper = res.isSuper == true
                        isAuthenticated = true
                        bootstrapWorkspace()
                    } else {
                        loginError = res.error ?: res.message ?: tr(language, "登录失败", "Login failed")
                    }
                }
                .onFailure { err ->
                    isAuthenticating = false
                    loginError = err.message ?: tr(language, "网络或服务器错误", "Network or server error")
                }
        }
    }

    fun logout() {
        sharing.stop()
        stopStreaming()
        stopSpeakingMessage()
        approvalInboxItems = emptyList()
        approvalInboxCanApprove = false
        approvalInboxError = null
        resolvingInboxApprovalIds = emptySet()
        readAloudVoices = emptyList()
        isReadAloudEnabled = false
        sessionLoadJob?.cancel()
        sessionLoadJob = null
        olderLoadJob?.cancel()
        olderLoadJob = null
        desktopPollJob?.cancel()
        desktopPollJob = null
        sdk.clearConversationCache()
        sdk.clearSessionAuth(keepUsername = rememberMe)
        lastSessionsSyncedAtMs = 0L
        token = ""
        tenantId = "default"
        isSuper = false
        isAuthenticated = false
        activeWebTool = null
        showNativeMetrics = false
        metricsBackStack = listOf(MetricsRoute.Dashboard)
        messages = emptyList()
        expandedUserMessageIds = emptySet()
        rawAiSessions = emptyList()
        rawCachedAiSessions = emptyList()
        rawDesktopAgentSessions = emptyList()
        rawArchivedSessions = emptyList()
        conversationPreferences = emptyList()
        sessions = emptyList()
        desktopAgentSessions = emptyList()
        archivedSessions = emptyList()
        sessionGroups = emptyList()
        unifiedSessionGroups = emptyList()
        activeDesktopSession = null
        activeDesktopCanSend = false
        activeDesktopCanSteer = false
        activeDesktopBusy = false
        activeDesktopReason = null
        activeDesktopSelectedModel = ""
        desktopModelsByProvider = emptyMap()
        desktopModelsLoading = false
        desktopModelsError = null
        desktopQueue = emptyList()
        regularQueue = emptyList()
        regularBeforeCursor = null
        desktopBeforeCursor = null
        desktopLoadedRawItems = emptyList()
        hasMoreOlderMessages = false
        isLoadingOlderMessages = false
        pendingAttachments = emptyList()
        skills = emptyList()
        schedules = emptyList()
        favoriteToolIds = emptyList()
        recentToolIds = emptyList()
        toolSearchQuery = ""
        selectedToolCategoryKey = "ALL"
        showArchivedSessions = false
        exportedSessionJson = null
        chatStatusBanner = null
        currentSessionId = null
        workMode = AppWorkMode.CHAT
    }

    fun bootstrapWorkspace() {
        if (token.isBlank()) return
        sdk.syncConversationCacheScope(username)
        lastSessionsSyncedAtMs = 0L
        loadModels()
        loadSuggestions()
        loadSessions()
        loadToolsCatalog()
        loadAlertSummary()
        loadApprovalInbox()
        loadReadAloudVoices()
        sharing.start()
        loadSkills()
        loadSchedules()
        loadToolNavState()
    }

    fun loadModels() {
        viewModelScope.launch {
            runCatching { sdk.api.getModels(token) }
                .onSuccess { res ->
                    models = res.models
                    if (selectedModelId.isBlank() && !res.defaultId.isNullOrBlank()) {
                        selectedModelId = res.defaultId!!
                    }
                }
        }
    }

    fun loadSuggestions() {
        viewModelScope.launch {
            runCatching { sdk.api.getSuggestions(token, 8) }
                .onSuccess { suggestions = it.items }
        }
    }

    fun loadSessionsIfStale(minIntervalMs: Long = 18_000L) {
        if (token.isBlank()) return
        if (sdk.shouldRefreshSessions(lastSessionsSyncedAtMs, minIntervalMs)) {
            loadSessions()
        }
    }

    fun loadSessions() {
        if (token.isBlank()) return
        val query = sessionSearchQuery
        viewModelScope.launch {
            runCatching { sdk.api.getSessions(token, query = query, limit = 80) }
                .onSuccess { res ->
                    lastSessionsSyncedAtMs = sdk.currentTimestampMs()
                    rawAiSessions = res.items
                    if (query.trim().isEmpty()) {
                        rawCachedAiSessions = res.items
                        sdk.conversationCache.reconcileAiSummaries(res.items)
                    }
                    regroupSessions()
                }
        }
        viewModelScope.launch {
            runCatching { sdk.api.getConversationListPreferences(token) }
                .onSuccess { res ->
                    conversationPreferences = res.items
                    regroupSessions()
                }
        }
        viewModelScope.launch {
            runCatching { sdk.api.getDesktopAgentSessions(token, query = query) }
                .onSuccess { res ->
                    lastSessionsSyncedAtMs = sdk.currentTimestampMs()
                    rawDesktopAgentSessions = res.items
                    regroupSessions()
                }
        }
    }

    fun regroupSessions() {
        val trimmedQuery = sessionSearchQuery.trim()
        val baseAi = if (trimmedQuery.isEmpty() || rawCachedAiSessions.isEmpty()) {
            rawAiSessions
        } else {
            val seen = rawAiSessions.mapTo(HashSet()) { it.id }
            rawAiSessions + rawCachedAiSessions.filter { !seen.contains(it.id) }
        }

        sessions = sdk.applyConversationPreferencesToAi(baseAi, conversationPreferences)
        desktopAgentSessions = sdk.applyConversationPreferencesToDesktop(rawDesktopAgentSessions, conversationPreferences)
        activeDesktopSession?.let { active ->
            desktopAgentSessions.firstOrNull { it.id == active.id && it.provider == active.provider }?.let {
                activeDesktopSession = it
            }
        }
        archivedSessions = sdk.mergeArchivedAiSessions(
            archivedApiItems = rawArchivedSessions,
            activeAiItems = baseAi,
            preferences = conversationPreferences,
            searchQuery = sessionSearchQuery
        )
        sessionGroups = sdk.groupSessionsByDate(sessions)
        unifiedSessionGroups = sdk.groupSidebarSessions(sessions, desktopAgentSessions, sessionSearchQuery, conversationPreferences, sharing.mine)
    }

    fun loadToolsCatalog() {
        viewModelScope.launch {
            val remote = runCatching { sdk.api.getCustomTools(token) }.getOrDefault(emptyList())
            tools = ToolCatalogMerger.merge(remote)
        }
    }

    fun loadAlertSummary() {
        viewModelScope.launch {
            runCatching { sdk.api.getAlertCenterSummary(token) }
                .onSuccess {
                    alertSummary = it
                    alertUnreadCount = it.unread
                }
        }
    }

    fun loadAlertCenter(filter: String = alertFilter) {
        if (token.isBlank()) return
        alertFilter = filter
        isLoadingAlertEvents = true
        alertError = null
        loadAlertSummary()
        viewModelScope.launch {
            runCatching { sdk.api.getAlertCenterEvents(token, filter = filter) }
                .onSuccess { res ->
                    alertEvents = res.events
                    isLoadingAlertEvents = false
                }
                .onFailure { err ->
                    alertError = err.message ?: tr(language, "告警加载失败", "Failed to load alerts")
                    isLoadingAlertEvents = false
                }
        }
    }

    fun setAlertCenterFilter(filter: String) {
        loadAlertCenter(filter)
    }

    fun markAlertRead(eventId: String) {
        if (token.isBlank() || eventId.isBlank()) return
        val wasUnread = alertEvents.firstOrNull { it.id == eventId }?.isUnread == true
        alertEvents = alertEvents.map { ev ->
            if (ev.id == eventId) ev.copy(status = "read") else ev
        }.let { list ->
            if (alertFilter == "unread") list.filter { it.isUnread } else list
        }
        if (wasUnread) {
            alertUnreadCount = (alertUnreadCount - 1).coerceAtLeast(0)
        }
        viewModelScope.launch {
            runCatching { sdk.api.markAlertEventsRead(token, listOf(eventId)) }
                .onSuccess { loadAlertCenter(alertFilter) }
                .onFailure { err -> alertError = err.message }
        }
    }

    fun markAllAlertsRead() {
        if (token.isBlank()) return
        alertEvents = if (alertFilter == "unread") emptyList() else alertEvents.map { it.copy(status = "read") }
        alertUnreadCount = 0
        viewModelScope.launch {
            runCatching { sdk.api.markAllAlertEventsRead(token) }
                .onSuccess { loadAlertCenter(alertFilter) }
                .onFailure { err -> alertError = err.message }
        }
    }

    fun archiveAlert(eventId: String) {
        if (token.isBlank() || eventId.isBlank()) return
        val wasUnread = alertEvents.firstOrNull { it.id == eventId }?.isUnread == true
        alertEvents = alertEvents.filterNot { it.id == eventId }
        if (wasUnread) {
            alertUnreadCount = (alertUnreadCount - 1).coerceAtLeast(0)
        }
        viewModelScope.launch {
            runCatching { sdk.api.archiveAlertEvent(token, eventId) }
                .onSuccess { loadAlertCenter(alertFilter) }
                .onFailure { err -> alertError = err.message }
        }
    }

    fun startNewChat() {
        resetActiveChatState(resetShellSurface = true)
    }

    private fun resetActiveChatState(resetShellSurface: Boolean) {
        stopStreaming()
        stopSpeakingMessage()
        sessionLoadJob?.cancel()
        sessionLoadJob = null
        olderLoadJob?.cancel()
        olderLoadJob = null
        desktopPollJob?.cancel()
        desktopPollJob = null
        currentSessionId = null
        activeDesktopSession = null
        activeDesktopCanSend = false
        activeDesktopCanSteer = false
        activeDesktopBusy = false
        activeDesktopReason = null
        activeDesktopSelectedModel = ""
        desktopModelsError = null
        desktopQueue = emptyList()
        regularQueue = emptyList()
        regularBeforeCursor = null
        desktopBeforeCursor = null
        desktopLoadedRawItems = emptyList()
        hasMoreOlderMessages = false
        isLoadingOlderMessages = false
        isLoadingSessionMessages = false
        messages = emptyList()
        pendingAttachments = emptyList()
        chatErrorBanner = null
        if (resetShellSurface) {
            showNativeMetrics = false
            activeWebTool = null
            workMode = AppWorkMode.CHAT
        }
    }

    fun openSidebarEntry(entry: SidebarSessionEntry) {
        entry.aiSession?.let { openSession(it) }
            ?: entry.desktopSession?.let { openDesktopSession(it) }
    }

    fun openSession(session: AiSessionSummary, forceRefresh: Boolean = false) {
        stopStreaming()
        stopSpeakingMessage()
        sessionLoadJob?.cancel()
        olderLoadJob?.cancel()
        olderLoadJob = null
        desktopPollJob?.cancel()
        desktopPollJob = null
        currentSessionId = session.id
        activeDesktopSession = null
        activeDesktopCanSend = false
        activeDesktopCanSteer = false
        activeDesktopBusy = false
        activeDesktopReason = null
        activeDesktopSelectedModel = ""
        desktopModelsError = null
        desktopQueue = emptyList()
        regularQueue = emptyList()
        regularBeforeCursor = null
        desktopBeforeCursor = null
        desktopLoadedRawItems = emptyList()
        hasMoreOlderMessages = false
        isLoadingOlderMessages = false
        pendingAttachments = emptyList()
        showNativeMetrics = false
        activeWebTool = null
        workMode = AppWorkMode.CHAT
        chatErrorBanner = null
        desktopDraftConflict = null

        sdk.syncConversationCacheScope(username)
        val cacheEval = sdk.conversationCache.evaluateAiSession(
            summary = session,
            lastSessionsSyncMs = lastSessionsSyncedAtMs,
            forceRefresh = forceRefresh
        )
        val cached = cacheEval.cached
        val hasCachedMessages = cached != null && cached.messages.isNotEmpty()
        if (cached != null && hasCachedMessages) {
            regularBeforeCursor = cached.beforeCursor
            hasMoreOlderMessages = cached.hasMore && !cached.beforeCursor.isNullOrBlank()
            messages = cached.messages
            isLoadingSessionMessages = false
            chatOpenScrollGeneration += 1
            // 共享对话总要同步一次：别人可能刚发了新消息
            if (cacheEval.decision == SessionCacheDecision.USE_CACHE_SKIP_NETWORK && !sharing.isShared(session.id)) {
                return
            }
        } else {
            messages = emptyList()
            isLoadingSessionMessages = true
        }

        val targetId = session.id
        sessionLoadJob = viewModelScope.launch {
            sharing.syncBeforeOpen(targetId)
            runCatching { sdk.api.getSessionMessages(token, targetId, limit = historyPageSize) }
                .onSuccess { res ->
                    if (currentSessionId == targetId && activeDesktopSession == null) {
                        isLoadingSessionMessages = false
                        val firstRawId = res.items.firstOrNull()?.id
                        val mapped = sdk.mapHistoryMessages(res.items)
                        val changed = !hasCachedMessages ||
                            mapped.size != messages.size ||
                            mapped.lastOrNull()?.id != messages.lastOrNull()?.id ||
                            mapped.lastOrNull()?.content != messages.lastOrNull()?.content
                        regularBeforeCursor = firstRawId
                        hasMoreOlderMessages = res.hasMore && !firstRawId.isNullOrBlank()
                        messages = mapped
                        if (changed) {
                            chatOpenScrollGeneration += 1
                        }
                        val latestSummary = sessions.firstOrNull { it.id == targetId } ?: session
                        sdk.conversationCache.saveAiSession(
                            sessionId = targetId,
                            messages = mapped,
                            sessionUpdatedAt = latestSummary.updatedAt,
                            sessionMessageCount = if (latestSummary.messageCount > 0) latestSummary.messageCount else res.total,
                            beforeCursor = firstRawId,
                            hasMore = res.hasMore,
                            isLocalWrite = false
                        )
                    }
                }
                .onFailure { err ->
                    if (currentSessionId == targetId && activeDesktopSession == null) {
                        isLoadingSessionMessages = false
                        if (!hasCachedMessages || forceRefresh) {
                            chatErrorBanner = err.message
                        }
                    }
                }
        }
    }

    /** 静默刷新当前普通会话消息并同步缓存，不重置当前滚动位置（录音内改名/声纹标记后原地刷新）。 */
    fun refreshActiveSessionMessagesQuietly() {
        val targetId = currentSessionId?.takeIf { it.isNotBlank() } ?: return
        if (activeDesktopSession != null || isStreaming) return
        viewModelScope.launch {
            runCatching { sdk.api.getSessionMessages(token, targetId, limit = historyPageSize) }
                .onSuccess { res ->
                    if (currentSessionId == targetId && activeDesktopSession == null) {
                        val firstRawId = res.items.firstOrNull()?.id
                        val mapped = sdk.mapHistoryMessages(res.items)
                        regularBeforeCursor = firstRawId
                        hasMoreOlderMessages = res.hasMore && !firstRawId.isNullOrBlank()
                        messages = mapped
                        val latestSummary = sessions.firstOrNull { it.id == targetId }
                        sdk.conversationCache.saveAiSession(
                            sessionId = targetId,
                            messages = mapped,
                            sessionUpdatedAt = latestSummary?.updatedAt,
                            sessionMessageCount = if ((latestSummary?.messageCount ?: 0) > 0) (latestSummary?.messageCount ?: res.total) else res.total,
                            beforeCursor = firstRawId,
                            hasMore = res.hasMore,
                            isLocalWrite = false
                        )
                    }
                }
        }
    }

    /** 展示短时操作反馈横幅，4.5 秒后自动收起（仍支持手动点 X 关闭）。 */
    fun showTransientStatusBanner(message: String) {
        val trimmed = message.trim()
        if (trimmed.isEmpty()) return
        chatStatusBanner = trimmed
        viewModelScope.launch {
            delay(4500L)
            if (chatStatusBanner == trimmed) {
                chatStatusBanner = null
            }
        }
    }

    fun openDesktopSession(session: DesktopAgentSessionSummary, forceRefresh: Boolean = false) {
        stopStreaming()
        stopSpeakingMessage()
        sessionLoadJob?.cancel()
        olderLoadJob?.cancel()
        olderLoadJob = null
        desktopPollJob?.cancel()
        desktopPollJob = null
        currentSessionId = null
        activeDesktopSession = session
        activeDesktopCanSend = false
        activeDesktopCanSteer = false
        activeDesktopBusy = session.busy
        activeDesktopReason = null
        activeDesktopSelectedModel = ""
        desktopModelsError = null
        desktopQueue = emptyList()
        regularQueue = emptyList()
        regularBeforeCursor = null
        desktopBeforeCursor = null
        desktopLoadedRawItems = emptyList()
        hasMoreOlderMessages = false
        isLoadingOlderMessages = false
        pendingAttachments = emptyList()
        showNativeMetrics = false
        activeWebTool = null
        workMode = AppWorkMode.CHAT
        chatErrorBanner = null
        desktopDraftConflict = null

        val cleanProvider = session.provider.trim().lowercase()
        if (forceRefresh || desktopModelsByProvider[cleanProvider].isNullOrEmpty()) {
            loadDesktopModels(session.provider, forceLive = false)
        }

        sdk.syncConversationCacheScope(username)
        val cacheEval = sdk.conversationCache.evaluateDesktopSession(
            summary = session,
            lastSessionsSyncMs = lastSessionsSyncedAtMs,
            forceRefresh = forceRefresh
        )
        val cached = cacheEval.cached
        val hasCachedMessages = cached != null && cached.rawItems.isNotEmpty()
        if (cached != null && hasCachedMessages) {
            desktopLoadedRawItems = cached.rawItems
            desktopBeforeCursor = cached.beforeCursor
            hasMoreOlderMessages = cached.hasMore && !cached.beforeCursor.isNullOrBlank()
            activeDesktopCanSend = cached.canSend
            activeDesktopCanSteer = cached.canSteer
            activeDesktopSelectedModel = cached.selectedModel
            activeDesktopReason = cached.reason
            messages = sdk.mapDesktopAgentMessages(cached.rawItems)
            isLoadingSessionMessages = false
            chatOpenScrollGeneration += 1
            // Desktop agent sessions can advance independently on the host; always sync latest tail on open.
            fetchDesktopMessages(session, passive = false)
        } else {
            messages = emptyList()
            isLoadingSessionMessages = true
            fetchDesktopMessages(session, passive = false)
        }
    }

    private fun fetchDesktopMessages(session: DesktopAgentSessionSummary, passive: Boolean) {
        val targetKey = session.stableKey
        val job = viewModelScope.launch {
            runCatching {
                sdk.api.getDesktopAgentMessages(
                    token = token,
                    provider = session.provider,
                    sessionId = session.id,
                    passive = passive,
                    limit = historyPageSize,
                    before = null
                )
            }
                .onSuccess { res ->
                    if (activeDesktopSession?.stableKey != targetKey) return@onSuccess
                    isLoadingSessionMessages = false
                    activeDesktopCanSend = res.canSend
                    activeDesktopCanSteer = res.canSteer
                    activeDesktopBusy = res.busy
                    activeDesktopReason = res.reason
                    desktopQueue = res.queue
                    res.selectedModel?.let { activeDesktopSelectedModel = it }
                    res.items?.let { incomingTail ->
                        val prevCount = messages.size
                        val prevLastId = messages.lastOrNull()?.id
                        val prevLastContent = messages.lastOrNull()?.content
                        val mergedRaw = if (!passive || desktopLoadedRawItems.isEmpty()) {
                            desktopBeforeCursor = res.nextBefore
                            hasMoreOlderMessages = res.hasMore && !res.nextBefore.isNullOrBlank()
                            incomingTail
                        } else {
                            sdk.mergeDesktopTailItems(desktopLoadedRawItems, incomingTail)
                        }
                        desktopLoadedRawItems = mergedRaw
                        val mapped = sdk.mapDesktopAgentMessages(mergedRaw)
                        messages = mapped
                        val changed = prevCount == 0 ||
                            mapped.size != prevCount ||
                            mapped.lastOrNull()?.id != prevLastId ||
                            mapped.lastOrNull()?.content != prevLastContent
                        if (!passive && changed) {
                            chatOpenScrollGeneration += 1
                        }
                        if (!res.busy && res.queue.isEmpty() && mergedRaw.isNotEmpty()) {
                            val summary = res.session
                                ?: desktopAgentSessions.firstOrNull { it.stableKey == targetKey }
                                ?: session
                            sdk.conversationCache.saveDesktopSession(
                                session = summary,
                                rawItems = mergedRaw,
                                beforeCursor = desktopBeforeCursor,
                                hasMore = hasMoreOlderMessages,
                                available = res.available,
                                canSend = res.canSend,
                                canSteer = res.canSteer,
                                selectedModel = res.selectedModel ?: activeDesktopSelectedModel,
                                reason = res.reason
                            )
                        }
                    }
                    if (!res.available) {
                        val note = res.error ?: res.reason
                        if (!note.isNullOrBlank() && messages.isEmpty()) {
                            chatStatusBanner = note
                        }
                    }
                    if (res.busy || res.queue.isNotEmpty()) {
                        scheduleDesktopPoll(session)
                    } else {
                        desktopPollJob?.cancel()
                        desktopPollJob = null
                    }
                }
                .onFailure { err ->
                    if (activeDesktopSession?.stableKey != targetKey) return@onFailure
                    isLoadingSessionMessages = false
                    if (!passive) chatErrorBanner = err.message
                }
        }
        if (!passive) sessionLoadJob = job
    }

    private fun scheduleDesktopPoll(session: DesktopAgentSessionSummary) {
        if (desktopPollJob?.isActive == true) return
        val targetKey = session.stableKey
        desktopPollJob = viewModelScope.launch {
            while (isActive) {
                delay(2500L)
                if (activeDesktopSession?.stableKey != targetKey || (!activeDesktopBusy && desktopQueue.isEmpty())) break
                if (!appInForeground) continue // no network chatter while the app is not visible
                runCatching {
                    sdk.api.getDesktopAgentMessages(
                        token = token,
                        provider = session.provider,
                        sessionId = session.id,
                        passive = true,
                        limit = historyPageSize,
                        before = null
                    )
                }
                    .onSuccess { res ->
                        if (activeDesktopSession?.stableKey != targetKey) return@onSuccess
                        activeDesktopCanSend = res.canSend
                        activeDesktopCanSteer = res.canSteer
                        activeDesktopBusy = res.busy
                        activeDesktopReason = res.reason
                        desktopQueue = res.queue
                        res.selectedModel?.let { activeDesktopSelectedModel = it }
                        res.items?.let { incomingTail ->
                            val mergedRaw = if (desktopLoadedRawItems.isEmpty()) {
                                desktopBeforeCursor = res.nextBefore
                                hasMoreOlderMessages = res.hasMore && !res.nextBefore.isNullOrBlank()
                                incomingTail
                            } else {
                                sdk.mergeDesktopTailItems(desktopLoadedRawItems, incomingTail)
                            }
                            desktopLoadedRawItems = mergedRaw
                            messages = sdk.mapDesktopAgentMessages(mergedRaw)
                        }
                    }
                if (!activeDesktopBusy && desktopQueue.isEmpty()) break
            }
            desktopPollJob = null
            loadSessions()
        }
    }

    fun loadOlderMessages() {
        if (isLoadingOlderMessages || !hasMoreOlderMessages || isLoadingSessionMessages) return
        val desktop = activeDesktopSession
        if (desktop != null) {
            val cursor = desktopBeforeCursor?.takeIf { it.isNotBlank() } ?: return
            val targetKey = desktop.stableKey
            isLoadingOlderMessages = true
            olderLoadJob = viewModelScope.launch {
                runCatching {
                    sdk.api.getDesktopAgentMessages(
                        token = token,
                        provider = desktop.provider,
                        sessionId = desktop.id,
                        passive = false,
                        limit = historyPageSize,
                        before = cursor
                    )
                }
                    .onSuccess { res ->
                        if (activeDesktopSession?.stableKey != targetKey) return@onSuccess
                        isLoadingOlderMessages = false
                        val olderItems = res.items.orEmpty()
                        desktopBeforeCursor = res.nextBefore
                        hasMoreOlderMessages = res.hasMore && !res.nextBefore.isNullOrBlank() && olderItems.isNotEmpty()
                        if (olderItems.isNotEmpty()) {
                            desktopLoadedRawItems = olderItems + desktopLoadedRawItems
                            messages = sdk.mapDesktopAgentMessages(desktopLoadedRawItems)
                            if (!activeDesktopBusy && desktopQueue.isEmpty()) {
                                val summary = res.session ?: desktop
                                sdk.conversationCache.saveDesktopSession(
                                    session = summary,
                                    rawItems = desktopLoadedRawItems,
                                    beforeCursor = desktopBeforeCursor,
                                    hasMore = hasMoreOlderMessages,
                                    available = res.available,
                                    canSend = res.canSend,
                                    canSteer = res.canSteer,
                                    selectedModel = activeDesktopSelectedModel,
                                    reason = res.reason
                                )
                            }
                        }
                    }
                    .onFailure {
                        if (activeDesktopSession?.stableKey == targetKey) {
                            isLoadingOlderMessages = false
                        }
                    }
            }
            return
        }

        val sessionId = currentSessionId ?: return
        val cursor = regularBeforeCursor?.takeIf { it.isNotBlank() } ?: return
        isLoadingOlderMessages = true
        olderLoadJob = viewModelScope.launch {
            runCatching { sdk.api.getSessionMessages(token, sessionId, limit = historyPageSize, before = cursor) }
                .onSuccess { res ->
                    if (currentSessionId != sessionId || activeDesktopSession != null) return@onSuccess
                    isLoadingOlderMessages = false
                    regularBeforeCursor = res.items.firstOrNull()?.id
                    hasMoreOlderMessages = res.hasMore && !regularBeforeCursor.isNullOrBlank() && res.items.isNotEmpty()
                    if (res.items.isNotEmpty()) {
                        val olderMapped = sdk.mapHistoryMessages(res.items)
                        val combined = sdk.mergeMessages(olderMapped + messages)
                        messages = combined
                        val summary = sessions.firstOrNull { it.id == sessionId }
                        sdk.conversationCache.saveAiSession(
                            sessionId = sessionId,
                            messages = combined,
                            sessionUpdatedAt = summary?.updatedAt,
                            sessionMessageCount = summary?.messageCount ?: combined.size,
                            beforeCursor = regularBeforeCursor,
                            hasMore = hasMoreOlderMessages,
                            isLocalWrite = false
                        )
                    }
                }
                .onFailure {
                    if (currentSessionId == sessionId && activeDesktopSession == null) {
                        isLoadingOlderMessages = false
                    }
                }
        }
    }

    fun deleteSession(session: AiSessionSummary) {
        viewModelScope.launch {
            runCatching { sdk.api.deleteSession(token, session.id) }
                .onSuccess {
                    rawAiSessions = rawAiSessions.filterNot { it.id == session.id }
                    rawCachedAiSessions = rawCachedAiSessions.filterNot { it.id == session.id }
                    rawArchivedSessions = rawArchivedSessions.filterNot { it.id == session.id }
                    conversationPreferences = conversationPreferences.filterNot { it.source == "mine" && it.id == session.id }
                    sdk.conversationCache.removeAiSession(session.id)
                    regroupSessions()
                    if (currentSessionId == session.id) {
                        resetActiveChatState(resetShellSurface = false)
                    }
                }
                .onFailure { chatErrorBanner = it.message }
        }
    }

    fun enhanceDraftPrompt() {
        val text = composerText.trim()
        if (text.isEmpty() || isEnhancingPrompt) return
        isEnhancingPrompt = true
        chatErrorBanner = null
        viewModelScope.launch {
            runCatching {
                sdk.api.enhancePrompt(
                    token = token,
                    request = EnhancePromptRequest(
                        text = text,
                        uiLanguage = language,
                        modelId = selectedModelId.ifBlank { null }
                    )
                )
            }
                .onSuccess { res ->
                    isEnhancingPrompt = false
                    val enhanced = res.prompt?.trim()
                    if (!enhanced.isNullOrEmpty()) {
                        composerText = enhanced
                    } else if (!res.error.isNullOrBlank()) {
                        chatErrorBanner = res.error
                    }
                }
                .onFailure { err ->
                    isEnhancingPrompt = false
                    chatErrorBanner = err.message
                }
        }
    }

    fun uploadUris(contentResolver: ContentResolver, uris: List<Uri>) {
        if (uris.isEmpty() || isUploadingFiles) return
        isUploadingFiles = true
        chatErrorBanner = null
        viewModelScope.launch {
            val drafts = withContext(Dispatchers.IO) {
                uris.take(5).mapNotNull { uri ->
                    val name = queryFileName(contentResolver, uri) ?: "attachment_${System.currentTimeMillis()}"
                    val mime = contentResolver.getType(uri) ?: "application/octet-stream"
                    val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@mapNotNull null
                    UploadAttachmentDraft(fileName = name, mimeType = mime, bytes = bytes)
                }
            }
            if (drafts.isEmpty()) {
                isUploadingFiles = false
                return@launch
            }
            runCatching { sdk.api.uploadFiles(token, drafts) }
                .onSuccess { res ->
                    isUploadingFiles = false
                    if (res.files.isNotEmpty()) {
                        pendingAttachments = pendingAttachments + res.files
                    } else if (!res.error.isNullOrBlank()) {
                        chatErrorBanner = res.error
                    }
                }
                .onFailure { err ->
                    isUploadingFiles = false
                    chatErrorBanner = err.message
                }
        }
    }

    fun removePendingAttachment(file: UploadedFileInfo) {
        pendingAttachments = pendingAttachments.filterNot { it.path == file.path }
    }

    fun cancelQueuedRegularPrompt(id: String) {
        regularQueue = regularQueue.filterNot { it.id == id }
    }

    fun flushRegularQueueIfIdle() {
        if (isStreaming || activeDesktopSession != null) return
        val next = regularQueue.firstOrNull() ?: return
        regularQueue = regularQueue.drop(1)
        val rawAttachments = sdk.attachmentsFromUploadedFiles(next.attachments)
        val (_, displayAtts) = sdk.extractMessageAttachmentsAndCleanText(
            rawContent = next.text,
            existingAttachments = rawAttachments
        )
        dispatchRegularChatPrompt(
            finalContent = next.text,
            cleanedUserText = next.displayText,
            resolvedAttachments = displayAtts.ifEmpty { rawAttachments },
            voiceMode = next.voiceMode
        )
    }

    fun cancelQueuedDesktopPrompt(requestId: String) {
        val desktop = activeDesktopSession ?: return
        val targetKey = desktop.stableKey
        viewModelScope.launch {
            runCatching {
                sdk.api.cancelDesktopAgentQueuedMessage(token, desktop.provider, desktop.id, requestId)
            }
                .onSuccess { res ->
                    if (activeDesktopSession?.stableKey == targetKey) {
                        desktopQueue = res.queue
                    }
                }
                .onFailure { err ->
                    if (activeDesktopSession?.stableKey == targetKey) {
                        chatErrorBanner = err.message
                    }
                }
        }
    }

    fun dismissDesktopDraftConflict() {
        desktopDraftConflict = null
    }

    fun resolveDesktopDraftConflict(action: String) {
        val conflict = desktopDraftConflict ?: return
        if (activeDesktopSession?.stableKey != conflict.sessionKey) {
            desktopDraftConflict = null
            return
        }
        desktopDraftConflict = null
        if (composerText.trim() == conflict.pendingText) {
            composerText = ""
        }
        sendPrompt(overridePrompt = conflict.pendingText, voiceMode = false, draftAction = action)
    }

    fun sendPrompt(overridePrompt: String? = null, voiceMode: Boolean = false, draftAction: String? = null) {
        val desktop = activeDesktopSession
        if (desktop != null) {
            if (!activeDesktopCanSend) {
                chatErrorBanner = activeDesktopReason ?: tr(language, "当前桌面连接只读，请在电脑端开启发送权限", "Desktop agent session is read-only")
                return
            }
            val text = (overridePrompt ?: composerText).trim()
            val attachedInfos = if (overridePrompt == null) sdk.attachmentsFromUploadedFiles(pendingAttachments) else emptyList()
            val rawSendText = if (overridePrompt == null) {
                sdk.appendFilesToPrompt(text, pendingAttachments, language).trim()
            } else {
                text
            }
            if (rawSendText.isEmpty() && attachedInfos.isEmpty()) return
            val (cleanedText, resolvedAttachments) = sdk.extractMessageAttachmentsAndCleanText(
                rawContent = rawSendText,
                existingAttachments = attachedInfos
            )
            chatErrorBanner = null
            desktopDraftConflict = null
            if (overridePrompt == null) {
                composerText = ""
                pendingAttachments = emptyList()
            }
            val shouldQueue = draftAction == null && (activeDesktopBusy || desktopQueue.isNotEmpty())
            val useSteer = activeDesktopBusy &&
                activeDesktopCanSteer &&
                desktopBusyMode == "steer" &&
                activeDesktopSelectedModel.isBlank()
            val desiredMode = when {
                !shouldQueue -> null
                useSteer -> "steer"
                else -> "queue"
            }
            val targetKey = desktop.stableKey
            val modelToSend = activeDesktopSelectedModel.ifBlank { null }
            val reqId = UUID.randomUUID().toString()

            if (desiredMode == "queue") {
                val optimisticQueueItem = DesktopAgentQueuedItem(
                    requestId = reqId,
                    text = cleanedText.ifBlank { rawSendText },
                    status = "queued"
                )
                desktopQueue = desktopQueue + optimisticQueueItem
                viewModelScope.launch {
                    runCatching {
                        sdk.api.sendDesktopAgentMessage(
                            token = token,
                            provider = desktop.provider,
                            sessionId = desktop.id,
                            request = DesktopAgentSendRequest(
                                text = rawSendText,
                                requestId = reqId,
                                mode = "queue",
                                model = modelToSend
                            )
                        )
                    }
                        .onSuccess { res ->
                            if (activeDesktopSession?.stableKey != targetKey) return@onSuccess
                            if (res.queue.isNotEmpty()) {
                                desktopQueue = res.queue
                            }
                            scheduleDesktopPoll(desktop)
                            loadSessions()
                        }
                        .onFailure { err ->
                            if (activeDesktopSession?.stableKey != targetKey) return@onFailure
                            desktopQueue = desktopQueue.filterNot { it.requestId == reqId }
                            chatErrorBanner = err.message
                        }
                }
                return
            }

            val optimisticId = UUID.randomUUID().toString()
            messages = messages + ChatMessage(
                id = optimisticId,
                role = "user",
                content = cleanedText,
                attachments = resolvedAttachments,
                rawContent = rawSendText,
                modelName = desktop.providerDisplayName()
            )
            activeDesktopBusy = true
            viewModelScope.launch {
                runCatching {
                    sdk.api.sendDesktopAgentMessage(
                        token = token,
                        provider = desktop.provider,
                        sessionId = desktop.id,
                        request = DesktopAgentSendRequest(
                            text = rawSendText,
                            requestId = reqId,
                            mode = desiredMode,
                            model = modelToSend,
                            draftAction = draftAction
                        )
                    )
                }
                    .onSuccess { res ->
                        if (activeDesktopSession?.stableKey != targetKey) return@onSuccess
                        res.draftLost?.takeIf { it.isNotBlank() }?.let { lostDesktopDraftText = it }
                        if (res.isDraftConflict) {
                            messages = messages.filterNot { it.id == optimisticId }
                            activeDesktopBusy = false
                            if (composerText.isBlank()) composerText = text
                            val draft = res.draft
                            if (draft != null) {
                                desktopDraftConflict = DesktopDraftConflictState(
                                    sessionKey = targetKey,
                                    provider = desktop.provider,
                                    sessionId = desktop.id,
                                    pendingText = rawSendText,
                                    draft = draft,
                                    message = res.error ?: tr(language, "桌面输入框有未发送内容", "Desktop composer has unsent text")
                                )
                            } else if (!res.error.isNullOrBlank()) {
                                chatErrorBanner = res.error
                            }
                            return@onSuccess
                        }
                        if (res.queue.isNotEmpty()) {
                            desktopQueue = res.queue
                            if (draftAction == "send") {
                                messages = messages.filterNot { it.id == optimisticId }
                                showTransientStatusBanner(
                                    tr(language, "已先发送桌面草稿，你的消息已自动排队", "Sent desktop draft first; your message is queued")
                                )
                            }
                        }
                        fetchDesktopMessages(desktop, passive = true)
                        scheduleDesktopPoll(desktop)
                        loadSessions()
                    }
                    .onFailure { err ->
                        if (activeDesktopSession?.stableKey != targetKey) return@onFailure
                        if (sdk.isBusyQueueableError(err.message)) {
                            // Race condition where desktop started between polls: enqueue transparently.
                            messages = messages.filterNot { it.id == optimisticId }
                            val fallbackReqId = UUID.randomUUID().toString()
                            desktopQueue = desktopQueue + DesktopAgentQueuedItem(
                                requestId = fallbackReqId,
                                text = cleanedText.ifBlank { rawSendText },
                                status = "queued"
                            )
                            runCatching {
                                sdk.api.sendDesktopAgentMessage(
                                    token = token,
                                    provider = desktop.provider,
                                    sessionId = desktop.id,
                                    request = DesktopAgentSendRequest(
                                        text = rawSendText,
                                        requestId = fallbackReqId,
                                        mode = "queue",
                                        model = modelToSend
                                    )
                                )
                            }
                                .onSuccess { res ->
                                    if (activeDesktopSession?.stableKey == targetKey) {
                                        if (res.queue.isNotEmpty()) desktopQueue = res.queue
                                        scheduleDesktopPoll(desktop)
                                    }
                                }
                                .onFailure { qErr ->
                                    if (activeDesktopSession?.stableKey == targetKey) {
                                        desktopQueue = desktopQueue.filterNot { it.requestId == fallbackReqId }
                                        activeDesktopBusy = false
                                        chatErrorBanner = qErr.message
                                    }
                                }
                        } else {
                            messages = messages.filterNot { it.id == optimisticId }
                            if (composerText.isBlank()) composerText = text
                            activeDesktopBusy = false
                            chatErrorBanner = err.message
                        }
                    }
            }
            return
        }

        val base = (overridePrompt ?: composerText).trim()
        val pendingSnapshot = if (overridePrompt == null) pendingAttachments else emptyList()
        val attachedInfos = if (overridePrompt == null) sdk.attachmentsFromUploadedFiles(pendingSnapshot) else emptyList()
        val finalContent = if (overridePrompt != null) {
            base
        } else {
            sdk.appendFilesToPrompt(base, pendingSnapshot, language).trim()
        }
        if (finalContent.isEmpty() && attachedInfos.isEmpty()) return

        val (cleanedUserText, resolvedAttachments) = sdk.extractMessageAttachmentsAndCleanText(
            rawContent = finalContent,
            existingAttachments = attachedInfos
        )

        chatErrorBanner = null
        if (overridePrompt == null) {
            composerText = ""
            pendingAttachments = emptyList()
        }

        if (isStreaming) {
            val preview = cleanedUserText.ifBlank {
                resolvedAttachments.joinToString(", ") { it.displayName }
            }
            regularQueue = regularQueue + QueuedChatPrompt(
                id = UUID.randomUUID().toString(),
                text = finalContent,
                displayText = preview,
                attachments = pendingSnapshot,
                voiceMode = voiceMode
            )
            return
        }

        dispatchRegularChatPrompt(
            finalContent = finalContent,
            cleanedUserText = cleanedUserText,
            resolvedAttachments = resolvedAttachments,
            voiceMode = voiceMode
        )
    }

    private fun dispatchRegularChatPrompt(
        finalContent: String,
        cleanedUserText: String,
        resolvedAttachments: List<ChatAttachment>,
        voiceMode: Boolean = false
    ) {
        val userId = UUID.randomUUID().toString()
        val userMsg = ChatMessage(
            id = userId,
            role = "user",
            content = cleanedUserText,
            attachments = resolvedAttachments,
            rawContent = finalContent
        )
        val assistantId = UUID.randomUUID().toString()
        val placeholder = ChatMessage(
            id = assistantId,
            role = "model",
            content = "",
            statusText = tr(language, "正在思考...", "Thinking..."),
            isStreaming = true
        )
        messages = messages + userMsg + placeholder
        isStreaming = true

        val historyDtos = messages.dropLast(1).map {
            ChatHistoryMessageDto(role = if (it.isUser) "user" else "model", content = it.historyContent)
        }

        activeStreamHandle = sdk.streamChat(
            token = token,
            messages = historyDtos,
            sessionId = currentSessionId,
            language = language,
            modelId = selectedModelId.ifBlank { null },
            voiceMode = voiceMode,
            onEvent = { applyStreamEvent(it, assistantId) },
            onComplete = { finishStreaming(assistantId, interrupted = false) },
            onError = { err ->
                val activePlaceholder = messages.firstOrNull { it.id == assistantId }
                val noPartialOutput = activePlaceholder == null ||
                    (activePlaceholder.content.isBlank() &&
                        activePlaceholder.thinking.isBlank() &&
                        activePlaceholder.toolCalls.isEmpty())
                if (noPartialOutput && sdk.isBusyQueueableError(err)) {
                    activeStreamHandle = null
                    isStreaming = false
                    messages = messages.filterNot { it.id == userId || it.id == assistantId }
                    regularQueue = listOf(
                        QueuedChatPrompt(
                            id = UUID.randomUUID().toString(),
                            text = finalContent,
                            displayText = cleanedUserText,
                            status = "queued",
                            voiceMode = voiceMode
                        )
                    ) + regularQueue
                    chatErrorBanner = null
                    viewModelScope.launch {
                        delay(800L)
                        if (!isStreaming && activeDesktopSession == null) {
                            flushRegularQueueIfIdle()
                        }
                    }
                } else {
                    chatErrorBanner = err
                    finishStreaming(assistantId, interrupted = true, errorNote = err)
                }
            }
        )
    }

    fun stopStreaming() {
        clearVoiceTurnCallbacks()
        activeStreamHandle?.cancel()
        activeStreamHandle = null
        if (!isStreaming) return
        messages = messages.map {
            if (!it.isUser && it.isStreaming) {
                val settledApprovals = it.approvals.map { ap ->
                    if (ap.isPending) {
                        ap.copy(
                            status = "settled",
                            chosenDecision = "aborted",
                            isSubmitting = false,
                            errorMessage = null
                        )
                    } else {
                        ap
                    }
                }
                it.copy(
                    statusText = null,
                    interrupted = true,
                    isStreaming = false,
                    approvals = settledApprovals
                )
            } else {
                it
            }
        }
        isStreaming = false
    }

    fun retryLastPrompt() {
        if (isStreaming) return
        val lastUser = messages.lastOrNull { it.isUser } ?: return
        sendPrompt(lastUser.content)
    }

    private fun applyStreamEvent(event: ChatStreamEvent, assistantId: String) {
        if (!event.sessionId.isNullOrBlank()) {
            currentSessionId = event.sessionId
        }
        messages = messages.map { cur ->
            if (cur.id != assistantId) return@map cur
            when (event.type) {
                StreamEventType.START -> cur
                StreamEventType.TITLE -> {
                    loadSessions()
                    cur
                }
                StreamEventType.STATUS -> cur.copy(statusText = event.text ?: cur.statusText)
                StreamEventType.THINKING -> cur.copy(
                    thinking = cur.thinking + event.text.orEmpty(),
                    statusText = tr(language, "深度思考中...", "Reasoning...")
                )
                StreamEventType.DELTA -> {
                    val nextContent = cur.content + event.text.orEmpty()
                    val seg = voiceSpeechSegmenter
                    val handler = voiceTurnClauseHandler
                    if (seg != null && handler != null) {
                        seg.consumeAccumulated(nextContent, isFinal = false).forEach { handler(it) }
                    }
                    cur.copy(
                        content = nextContent,
                        statusText = null
                    )
                }
                StreamEventType.TOOL_START -> {
                    val callId = event.callId ?: UUID.randomUUID().toString()
                    val trace = ToolCallTrace(
                        callId = callId,
                        toolName = event.toolName ?: "tool",
                        argsSummary = event.toolArgsSummary.orEmpty(),
                        isFinished = false
                    )
                    val updated = cur.toolCalls.filterNot { it.callId == callId } + trace
                    cur.copy(
                        statusText = tr(language, "正在调用 ${trace.toolName}...", "Running ${trace.toolName}..."),
                        toolCalls = updated
                    )
                }
                StreamEventType.TOOL_RESULT -> {
                    val callId = event.callId ?: event.toolName.orEmpty()
                    val existing = cur.toolCalls.firstOrNull { it.callId == callId }
                    val trace = ToolCallTrace(
                        callId = callId,
                        toolName = existing?.toolName ?: event.toolName ?: "tool",
                        argsSummary = existing?.argsSummary.orEmpty(),
                        summary = event.text.orEmpty(),
                        ok = event.toolOk,
                        durationMs = event.durationMs,
                        isFinished = true,
                        previewPaths = event.previewPaths
                    )
                    val updated = if (existing != null) {
                        cur.toolCalls.map { if (it.callId == callId) trace else it }
                    } else {
                        cur.toolCalls + trace
                    }
                    cur.copy(statusText = null, toolCalls = updated)
                }
                StreamEventType.APPROVAL -> {
                    val ap = event.approval ?: return@map cur
                    val nextApprovals = if (cur.approvals.any { it.callId == ap.callId || it.id == ap.id }) {
                        cur.approvals.map { if (it.callId == ap.callId || it.id == ap.id) ap else it }
                    } else {
                        cur.approvals + ap
                    }
                    cur.copy(
                        statusText = tr(language, "等待确认...", "Awaiting approval..."),
                        approvals = nextApprovals
                    )
                }
                StreamEventType.APPROVAL_RESULT -> {
                    val matchKey = event.callId.orEmpty()
                    val nextApprovals = cur.approvals.map { ap ->
                        if (ap.callId == matchKey || ap.id == matchKey) {
                            ap.copy(
                                status = "settled",
                                chosenDecision = event.approvalDecision ?: ap.chosenDecision ?: "allow",
                                chosenScope = event.approvalScope,
                                isSubmitting = false,
                                errorMessage = null
                            )
                        } else {
                            ap
                        }
                    }
                    val waitingLabel = tr(language, "等待确认...", "Awaiting approval...")
                    val nextStatus = if (cur.statusText == waitingLabel) null else cur.statusText
                    cur.copy(statusText = nextStatus, approvals = nextApprovals)
                }
                StreamEventType.MODEL_ROUND, StreamEventType.COMPACTION -> {
                    if (!event.text.isNullOrBlank()) cur.copy(statusText = event.text) else cur
                }
                StreamEventType.DONE -> {
                    val rawFinal = event.text.orEmpty().ifBlank { cur.content }
                    val (cleanedText, extractedAtts) = sdk.extractMessageAttachmentsAndCleanText(
                        rawContent = rawFinal,
                        existingAttachments = cur.attachments
                    )
                    val settledApprovals = cur.approvals.map { ap ->
                        if (ap.isPending) {
                            ap.copy(status = "settled", chosenDecision = "timeout", isSubmitting = false, errorMessage = null)
                        } else {
                            ap
                        }
                    }
                    cur.copy(
                        content = cleanedText,
                        attachments = extractedAtts,
                        rawContent = rawFinal,
                        statusText = null,
                        inputTokens = event.inputTokens ?: cur.inputTokens,
                        outputTokens = event.outputTokens ?: cur.outputTokens,
                        modelName = event.modelName ?: cur.modelName,
                        isStreaming = false,
                        approvals = settledApprovals
                    )
                }
                StreamEventType.ERROR -> {
                    val err = event.errorMessage ?: tr(language, "响应异常", "Stream error")
                    chatErrorBanner = err
                    val settledApprovals = cur.approvals.map { ap ->
                        if (ap.isPending) {
                            ap.copy(status = "settled", chosenDecision = "aborted", isSubmitting = false, errorMessage = null)
                        } else {
                            ap
                        }
                    }
                    cur.copy(
                        content = cur.content.ifBlank { "[$err]" },
                        statusText = null,
                        interrupted = true,
                        isStreaming = false,
                        approvals = settledApprovals
                    )
                }
            }
        }
    }

    private fun finishStreaming(assistantId: String, interrupted: Boolean, errorNote: String? = null) {
        activeStreamHandle = null
        isStreaming = false
        var finalContent = ""
        var finalRawContent = ""
        messages = messages.map { cur ->
            if (cur.id != assistantId) cur
            else {
                val rawFinal = if (cur.content.isBlank() && errorNote != null) {
                    "[$errorNote]"
                } else {
                    cur.rawContent ?: cur.content
                }
                val (cleanedText, extractedAtts) = sdk.extractMessageAttachmentsAndCleanText(
                    rawContent = rawFinal,
                    existingAttachments = cur.attachments
                )
                finalRawContent = rawFinal
                finalContent = cleanedText
                val settledApprovals = cur.approvals.map { ap ->
                    if (ap.isPending) {
                        ap.copy(
                            status = "settled",
                            chosenDecision = if (cur.interrupted || interrupted) "aborted" else "timeout",
                            isSubmitting = false,
                            errorMessage = null
                        )
                    } else {
                        ap
                    }
                }
                cur.copy(
                    content = cleanedText,
                    attachments = extractedAtts,
                    rawContent = rawFinal,
                    statusText = null,
                    interrupted = cur.interrupted || interrupted,
                    isStreaming = false,
                    approvals = settledApprovals
                )
            }
        }
        if (!interrupted) {
            val seg = voiceSpeechSegmenter
            val handler = voiceTurnClauseHandler
            if (seg != null && handler != null) {
                seg.consumeAccumulated(finalRawContent, isFinal = true).forEach { handler(it) }
            }
        }
        val callback = voiceTurnCompletion
        clearVoiceTurnCallbacks()
        callback?.invoke(finalContent)
        val sid = currentSessionId
        if (sid != null && activeDesktopSession == null && messages.isNotEmpty()) {
            val summary = sessions.firstOrNull { it.id == sid }
            sdk.conversationCache.saveAiSession(
                sessionId = sid,
                messages = messages,
                sessionUpdatedAt = summary?.updatedAt,
                sessionMessageCount = messages.size,
                beforeCursor = regularBeforeCursor,
                hasMore = hasMoreOlderMessages,
                isLocalWrite = true
            )
        }
        loadSessions()
        if (!interrupted && regularQueue.isNotEmpty() && activeDesktopSession == null) {
            viewModelScope.launch {
                delay(160L)
                if (!isStreaming && activeDesktopSession == null && regularQueue.isNotEmpty()) {
                    flushRegularQueueIfIdle()
                }
            }
        }
    }

    fun submitApproval(messageId: String, approval: PendingApproval, decision: String, scope: String? = null) {
        if (!approval.isPending || approval.isSubmitting || token.isBlank()) return
        updateApprovalState(messageId = messageId, approvalId = approval.id) { ap ->
            ap.copy(isSubmitting = true, errorMessage = null)
        }
        sdk.resolveApproval(
            token = token,
            approvalId = approval.id,
            decision = decision,
            scope = scope,
            approvalUrl = approval.approvalUrl,
            onSuccess = { res ->
                val resolvedDecision = res.decision.ifBlank { decision }
                val resolvedScope = res.scope ?: scope
                updateApprovalState(messageId = messageId, approvalId = approval.id) { ap ->
                    ap.copy(
                        status = "settled",
                        chosenDecision = resolvedDecision,
                        chosenScope = resolvedScope,
                        isSubmitting = false,
                        errorMessage = null
                    )
                }
            },
            onError = { err ->
                val expired = err.contains("404") || err.contains("过期") || err.contains("不存在")
                updateApprovalState(messageId = messageId, approvalId = approval.id) { ap ->
                    if (expired) {
                        ap.copy(
                            status = "settled",
                            chosenDecision = "timeout",
                            isSubmitting = false,
                            errorMessage = null
                        )
                    } else {
                        ap.copy(isSubmitting = false, errorMessage = err)
                    }
                }
            }
        )
    }

    private fun updateApprovalState(
        messageId: String,
        approvalId: String,
        transform: (PendingApproval) -> PendingApproval
    ) {
        messages = messages.map { msg ->
            if (msg.id != messageId || msg.approvals.none { it.id == approvalId }) {
                msg
            } else {
                msg.copy(
                    approvals = msg.approvals.map { ap ->
                        if (ap.id == approvalId) transform(ap) else ap
                    }
                )
            }
        }
    }

    // --- Tool Hub & KPI Monitor Navigation ---

    fun openTool(tool: PlatformTool) {
        recordToolOpened(tool.id)
        if (tool.isNative || tool.routePath == "native://kpi-monitor") {
            openMetricsModule()
        } else {
            activeWebTool = tool
        }
    }

    fun openWebSettings(tab: String? = null) {
        val cleanTab = tab?.trim().orEmpty()
        val route = if (cleanTab.isNotEmpty()) "/?openSettings=$cleanTab" else "/?openSettings=1"
        activeWebTool = PlatformTool(
            id = "web-settings",
            routePath = route,
            titleZh = "完整版设置",
            titleEn = "Full Web Settings",
            descZh = "网页完整版平台设置",
            descEn = "Full web platform settings",
            iconKey = "settings",
            category = ToolCategory.WORKFLOW,
            isNative = false,
            updatedAt = null
        )
    }

    // --- Single-Message Fish Audio Read-Aloud ---

    fun stopSpeakingMessage() {
        messageSpeechHandle?.cancel()
        messageSpeechHandle = null
        runCatching { messageSpeechPlayer?.stop() }
        runCatching { messageSpeechPlayer?.release() }
        messageSpeechPlayer = null
        runCatching { messageSpeechTempFile?.delete() }
        messageSpeechTempFile = null
        speakingMessageId = null
        loadingSpeechMessageId = null
    }

    fun toggleSpeakMessage(context: Context, message: ChatMessage) {
        if (speakingMessageId == message.id || loadingSpeechMessageId == message.id) {
            stopSpeakingMessage()
            return
        }
        if (token.isBlank()) return
        val clean = sdk.prepareSpeechText(message.content, 1800)
        if (clean.isBlank()) return

        stopSpeakingMessage()
        loadingSpeechMessageId = message.id
        val targetId = message.id
        val appCtx = context.applicationContext

        messageSpeechHandle = sdk.synthesizeSpeech(
            token = token,
            text = clean,
            language = language,
            voice = selectedVoicePersona,
            turnId = null,
            onSuccess = { audio ->
                if (loadingSpeechMessageId != targetId) return@synthesizeSpeech
                messageSpeechHandle = null
                viewModelScope.launch {
                    val ext = if (audio.mimeType.contains("mpeg", ignoreCase = true) || audio.mimeType.contains("mp3", ignoreCase = true)) {
                        "mp3"
                    } else {
                        "wav"
                    }
                    val tempFile = withContext(Dispatchers.IO) {
                        runCatching {
                            val f = File(appCtx.cacheDir, "dc_msg_tts_${System.currentTimeMillis()}.$ext")
                            FileOutputStream(f).use { it.write(audio.bytes) }
                            f
                        }.getOrNull()
                    }
                    if (tempFile == null || loadingSpeechMessageId != targetId) {
                        runCatching { tempFile?.delete() }
                        if (loadingSpeechMessageId == targetId) {
                            loadingSpeechMessageId = null
                            chatErrorBanner = if (language == "en") "Audio playback failed" else "语音播放失败"
                        }
                        return@launch
                    }
                    try {
                        val player = MediaPlayer()
                        messageSpeechTempFile = tempFile
                        messageSpeechPlayer = player
                        player.setAudioAttributes(
                            AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_MEDIA)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build()
                        )
                        player.setDataSource(tempFile.absolutePath)
                        player.setOnCompletionListener {
                            if (speakingMessageId == targetId) {
                                stopSpeakingMessage()
                            } else {
                                runCatching { player.release() }
                                runCatching { tempFile.delete() }
                            }
                        }
                        player.setOnErrorListener { _, _, _ ->
                            if (speakingMessageId == targetId || loadingSpeechMessageId == targetId) {
                                stopSpeakingMessage()
                                chatErrorBanner = if (language == "en") "Audio playback failed" else "语音播放失败"
                            }
                            true
                        }
                        player.setOnPreparedListener { mp ->
                            if (loadingSpeechMessageId == targetId) {
                                loadingSpeechMessageId = null
                                speakingMessageId = targetId
                                runCatching { mp.start() }.onFailure {
                                    stopSpeakingMessage()
                                    chatErrorBanner = if (language == "en") "Audio playback failed" else "语音播放失败"
                                }
                            } else {
                                runCatching { mp.release() }
                                runCatching { tempFile.delete() }
                            }
                        }
                        player.prepareAsync()
                    } catch (_: Exception) {
                        stopSpeakingMessage()
                        chatErrorBanner = if (language == "en") "Audio playback failed" else "语音播放失败"
                    }
                }
            },
            onError = { err ->
                if (loadingSpeechMessageId == targetId) {
                    messageSpeechHandle = null
                    loadingSpeechMessageId = null
                    chatErrorBanner = err
                }
            }
        )
    }

    // --- Global Approval Inbox ---

    fun loadApprovalInbox() {
        if (token.isBlank()) return
        isLoadingApprovalInbox = true
        approvalInboxError = null
        sdk.fetchApprovalInbox(
            token = token,
            onSuccess = { res ->
                approvalInboxItems = res.items
                approvalInboxCanApprove = res.canApprove
                isLoadingApprovalInbox = false
            },
            onError = { err ->
                approvalInboxError = err
                isLoadingApprovalInbox = false
            }
        )
    }

    fun resolveInboxApproval(item: ApprovalInboxItem, decision: String) {
        if (token.isBlank() || item.id in resolvingInboxApprovalIds) return
        resolvingInboxApprovalIds = resolvingInboxApprovalIds + item.id
        approvalInboxError = null
        sdk.resolveApproval(
            token = token,
            approvalId = item.id,
            decision = decision,
            scope = null,
            approvalUrl = null,
            onSuccess = {
                resolvingInboxApprovalIds = resolvingInboxApprovalIds - item.id
                approvalInboxItems = approvalInboxItems.filterNot { it.id == item.id }
                loadApprovalInbox()
            },
            onError = { err ->
                resolvingInboxApprovalIds = resolvingInboxApprovalIds - item.id
                approvalInboxError = err
            }
        )
    }

    // --- Voice Input, Camera Upload, Skills, Session Lifecycle, Schedules & Tool Nav Sync (P1) ---

    fun startVoiceRecording(context: Context) {
        if (isRecordingVoice || isTranscribingVoice) return
        chatErrorBanner = null
        val rec = speechRecorder ?: AudioSpeechRecorder(context.applicationContext, viewModelScope).also {
            speechRecorder = it
        }
        val started = rec.start(
            onSamples = { samples, secs ->
                voiceWaveformSamples = samples
                voiceElapsedSeconds = secs
            },
            onError = { err ->
                isRecordingVoice = false
                chatErrorBanner = err
            }
        )
        if (started) {
            isRecordingVoice = true
        }
    }

    fun cancelVoiceRecording() {
        speechRecorder?.cancel()
        isRecordingVoice = false
        voiceElapsedSeconds = 0
        voiceWaveformSamples = List(AudioSpeechRecorder.BAR_COUNT) { 0.14f }
    }

    fun finishVoiceRecording(sendImmediately: Boolean) {
        val bytes = speechRecorder?.stopAndReadBytes()
        isRecordingVoice = false
        voiceElapsedSeconds = 0
        voiceWaveformSamples = List(AudioSpeechRecorder.BAR_COUNT) { 0.14f }
        if (bytes == null || bytes.size < 44) {
            chatErrorBanner = tr(language, "录音时间太短，请重试", "Recording is too short")
            return
        }
        isTranscribingVoice = true
        chatErrorBanner = null
        chatStatusBanner = tr(language, "正在识别语音...", "Transcribing voice...")
        viewModelScope.launch {
            runCatching {
                sdk.api.transcribeSpeech(
                    token = token,
                    audioBytes = bytes,
                    fileName = "voice.m4a",
                    mimeType = "audio/mp4"
                )
            }
                .onSuccess { res ->
                    isTranscribingVoice = false
                    chatStatusBanner = null
                    val spoken = res.text.trim()
                    if (spoken.isEmpty()) {
                        chatErrorBanner = res.error ?: tr(language, "未识别到有效语音，请重试", "No speech recognized")
                        return@onSuccess
                    }
                    if (sendImmediately) {
                        val combined = if (composerText.isBlank()) spoken else "${composerText.trim()} $spoken"
                        composerText = combined
                        sendPrompt()
                    } else {
                        composerText = if (composerText.isBlank()) spoken else "$composerText $spoken"
                    }
                }
                .onFailure { err ->
                    isTranscribingVoice = false
                    chatStatusBanner = null
                    chatErrorBanner = err.message ?: tr(language, "语音识别失败", "Voice recognition failed")
                }
        }
    }

    // --- Live Hands-Free AI Voice Conversation ---

    private fun playStudioCue(appCtx: Context, isOpen: Boolean) {
        if (isVoiceChatSpeechMuted) return
        viewModelScope.launch {
            runCatching {
                applyVoiceAudioRoute(appCtx)
                val wav = withContext(Dispatchers.Default) {
                    if (isOpen) {
                        DragonClawHelpers.generateVoiceOpenCueWav(24_000)
                    } else {
                        DragonClawHelpers.generateVoiceCloseCueWav(24_000)
                    }
                }
                if (wav.size <= 44) return@launch
                val pcmLen = wav.size - 44
                val track = withContext(Dispatchers.IO) {
                    runCatching { voiceCueTrack?.stop() }
                    runCatching { voiceCueTrack?.release() }
                    val attrs = AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                    val format = AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(24_000)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()
                    val minBuf = AudioTrack.getMinBufferSize(
                        24_000,
                        AudioFormat.CHANNEL_OUT_MONO,
                        AudioFormat.ENCODING_PCM_16BIT
                    ).coerceAtLeast(pcmLen)
                    AudioTrack.Builder()
                        .setAudioAttributes(attrs)
                        .setAudioFormat(format)
                        .setBufferSizeInBytes(minBuf)
                        .setTransferMode(AudioTrack.MODE_STATIC)
                        .build().apply {
                            write(wav, 44, pcmLen)
                            setVolume(0.85f)
                        }
                }
                voiceCueTrack = track
                track.play()
                delay(340L)
                if (voiceCueTrack === track) {
                    runCatching { track.stop() }
                    runCatching { track.release() }
                    voiceCueTrack = null
                }
            }
        }
    }

    fun startVoiceConversation(context: Context) {
        val appCtx = context.applicationContext
        voiceAppContext = appCtx
        ensureTtsInitialized(appCtx)
        voiceResumeJob?.cancel()
        voiceResumeJob = null
        stopAllVoicePlayback()
        clearVoiceTurnCallbacks()
        if (isRecordingVoice) cancelVoiceRecording()
        if (activeDesktopSession != null) startNewChat()

        voiceAudioRoute = VoiceAudioRoute.SPEAKER
        applyVoiceAudioRoute(appCtx)
        isVoiceChatActive = true
        voiceChatErrorText = null
        voiceChatUserTranscript = ""
        voiceChatAssistantTranscript = ""
        playStudioCue(appCtx, isOpen = true)
        voiceChatPhase = VoiceChatPhase.PAUSED
        voiceResumeJob = viewModelScope.launch {
            delay(220L)
            if (isVoiceChatActive) {
                beginVoiceConversationListening()
            }
        }
    }

    fun endVoiceConversation() {
        voiceResumeJob?.cancel()
        voiceResumeJob = null
        stopAllVoicePlayback()
        speechRecorder?.cancel()
        clearVoiceTurnCallbacks()
        if (isStreaming) stopStreaming()
        val appCtx = voiceAppContext
        val shouldPlayCloseCue = appCtx != null && !isVoiceChatSpeechMuted
        isVoiceChatActive = false
        voiceChatPhase = VoiceChatPhase.IDLE
        voiceChatAudioLevel = 0.14f
        voiceChatHasSpeech = false
        if (shouldPlayCloseCue && appCtx != null) {
            playStudioCue(appCtx, isOpen = false)
            viewModelScope.launch {
                delay(380L)
                if (!isVoiceChatActive) {
                    resetVoiceAudioRoute(appCtx)
                }
            }
        } else {
            appCtx?.let { resetVoiceAudioRoute(it) }
        }
    }

    fun toggleVoiceChatPause() {
        voiceResumeJob?.cancel()
        if (voiceChatPhase == VoiceChatPhase.PAUSED) {
            voiceAppContext?.let { applyVoiceAudioRoute(it) }
            beginVoiceConversationListening()
        } else {
            stopAllVoicePlayback()
            speechRecorder?.cancel()
            voiceChatPhase = VoiceChatPhase.PAUSED
            voiceChatAudioLevel = 0.14f
            voiceChatHasSpeech = false
        }
    }

    fun cycleVoiceAudioRoute(context: Context? = voiceAppContext) {
        val next = voiceAudioRoute.next()
        voiceAudioRoute = next
        val ctx = context?.applicationContext ?: voiceAppContext
        if (ctx != null) {
            voiceAppContext = ctx
        }
        if (next == VoiceAudioRoute.MUTED) {
            stopAllVoicePlayback()
            if (voiceChatPhase == VoiceChatPhase.SPEAKING) {
                scheduleNextVoiceChatListening()
            }
            return
        }
        ctx?.let { applyVoiceAudioRoute(it) }
    }

    fun toggleVoiceChatMute() {
        cycleVoiceAudioRoute()
    }

    private fun detectExternalVoiceHeadset(am: AudioManager): Boolean {
        val outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        return outputs.any { dev ->
            when (dev.type) {
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
                AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
                AudioDeviceInfo.TYPE_USB_HEADSET -> true
                else -> Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    (dev.type == AudioDeviceInfo.TYPE_BLE_HEADSET || dev.type == AudioDeviceInfo.TYPE_BLE_SPEAKER)
            }
        }
    }

    private fun applyVoiceAudioRoute(appCtx: Context) {
        val am = appCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        runCatching {
            hasExternalVoiceHeadset = detectExternalVoiceHeadset(am)
            if (voiceAudioRoute == VoiceAudioRoute.MUTED) return@runCatching
            am.mode = AudioManager.MODE_IN_COMMUNICATION
            val useSpeaker = voiceAudioRoute == VoiceAudioRoute.SPEAKER
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val devices = am.availableCommunicationDevices
                val target = if (useSpeaker) {
                    devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                } else {
                    devices.firstOrNull {
                        it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                            it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                            it.type == AudioDeviceInfo.TYPE_USB_HEADSET ||
                            it.type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
                            it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                    } ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
                }
                if (target != null) {
                    am.setCommunicationDevice(target)
                }
            } else {
                @Suppress("DEPRECATION")
                runCatching { am.isSpeakerphoneOn = useSpeaker }
            }
        }
    }

    private fun resetVoiceAudioRoute(appCtx: Context) {
        val am = appCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                am.clearCommunicationDevice()
            }
            @Suppress("DEPRECATION")
            am.isSpeakerphoneOn = false
            am.mode = AudioManager.MODE_NORMAL
        }
    }

    fun submitVoiceConversationTurn() {
        if (!isVoiceChatActive || voiceChatPhase != VoiceChatPhase.LISTENING) return
        finishVoiceConversationListeningAndSend()
    }

    fun interruptAndListenInVoiceChat() {
        voiceResumeJob?.cancel()
        stopAllVoicePlayback()
        clearVoiceTurnCallbacks()
        if (isStreaming) stopStreaming()
        voiceChatErrorText = null
        voiceChatPhase = VoiceChatPhase.PAUSED
        voiceResumeJob = viewModelScope.launch {
            delay(140L)
            if (isVoiceChatActive) beginVoiceConversationListening()
        }
    }

    private fun ensureTtsInitialized(appCtx: Context) {
        if (ttsEngine != null) return
        ttsEngine = TextToSpeech(appCtx) { status ->
            ttsReady = status == TextToSpeech.SUCCESS
            if (ttsReady) {
                val locale = if (language == "en") Locale.US else Locale.SIMPLIFIED_CHINESE
                runCatching { ttsEngine?.language = locale }
                ttsEngine?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) = Unit
                    override fun onDone(utteranceId: String?) {
                        viewModelScope.launch {
                            ttsCompletionContinuation?.let { cont ->
                                ttsCompletionContinuation = null
                                if (cont.isActive) cont.resume(Unit)
                            }
                        }
                    }

                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) {
                        viewModelScope.launch {
                            ttsCompletionContinuation?.let { cont ->
                                ttsCompletionContinuation = null
                                if (cont.isActive) cont.resume(Unit)
                            }
                        }
                    }
                })
            }
        }
    }

    private fun beginVoiceConversationListening() {
        val ctx = voiceAppContext ?: return
        if (!isVoiceChatActive) return
        voiceResumeJob?.cancel()
        stopAllVoicePlayback()
        voiceChatErrorText = null
        voiceChatHasSpeech = false
        voiceChatAudioLevel = 0.14f
        voiceChatPhase = VoiceChatPhase.LISTENING

        val rec = speechRecorder ?: AudioSpeechRecorder(ctx, viewModelScope).also {
            speechRecorder = it
        }
        val started = rec.start(
            onSamples = { samples, secs ->
                voiceWaveformSamples = samples
                voiceElapsedSeconds = secs
            },
            onError = { err ->
                voiceChatErrorText = err
                voiceChatPhase = VoiceChatPhase.PAUSED
            },
            onLevel = { level, hasSpeech ->
                voiceChatAudioLevel = level
                voiceChatHasSpeech = hasSpeech
            },
            onSilenceDetected = {
                viewModelScope.launch {
                    finishVoiceConversationListeningAndSend()
                }
            }
        )
        if (!started) {
            voiceChatPhase = VoiceChatPhase.PAUSED
        }
    }

    private fun finishVoiceConversationListeningAndSend() {
        if (!isVoiceChatActive || voiceChatPhase != VoiceChatPhase.LISTENING) return
        val bytes = speechRecorder?.stopAndReadBytes()
        voiceChatAudioLevel = 0.14f
        voiceChatHasSpeech = false
        if (bytes == null || bytes.size < 64) {
            scheduleVoiceRetry(tr(language, "没有听清，请再说一次", "Didn't catch that, listening again..."))
            return
        }

        voiceChatPhase = VoiceChatPhase.TRANSCRIBING
        voiceChatErrorText = null
        viewModelScope.launch {
            runCatching {
                sdk.api.transcribeSpeech(
                    token = token,
                    audioBytes = bytes,
                    fileName = "voice.m4a",
                    mimeType = "audio/mp4"
                )
            }
                .onSuccess { res ->
                    if (!isVoiceChatActive) return@onSuccess
                    val spoken = res.text.trim()
                    if (spoken.isEmpty()) {
                        scheduleVoiceRetry(res.error ?: tr(language, "未识别到语音，请再试一次", "No speech recognized"))
                        return@onSuccess
                    }
                    if (activeDesktopSession != null) startNewChat()
                    if (isStreaming) stopStreaming()
                    val turnId = UUID.randomUUID().toString()
                    resetVoiceTurnPipeline(turnId)
                    voiceChatUserTranscript = spoken
                    voiceChatAssistantTranscript = ""
                    voiceChatPhase = VoiceChatPhase.THINKING
                    voiceSpeechSegmenter = StreamingSpeechSegmenter()
                    voiceTurnClauseHandler = { clause ->
                        if (isVoiceChatActive && activeVoiceTurnId == turnId) {
                            enqueueVoiceSpeechClause(clause, turnId)
                        }
                    }
                    voiceTurnCompletion = { reply ->
                        if (isVoiceChatActive && activeVoiceTurnId == turnId) {
                            handleVoiceReplyCompleted(reply, turnId)
                        }
                    }
                    sendPrompt(spoken, voiceMode = true)
                }
                .onFailure { err ->
                    if (!isVoiceChatActive) return@onFailure
                    scheduleVoiceRetry(err.message ?: tr(language, "语音识别失败", "Voice recognition failed"))
                }
        }
    }

    private fun appendVoiceTranscriptClause(clean: String) {
        val current = voiceChatAssistantTranscript
        voiceChatAssistantTranscript = when {
            current.isEmpty() -> clean
            clean.firstOrNull()?.let { it.code < 128 && it.isLetterOrDigit() } == true -> "$current $clean"
            else -> "$current$clean"
        }
    }

    private fun enqueueVoiceSpeechClause(clause: String, turnId: String) {
        if (!isVoiceChatActive || activeVoiceTurnId != turnId) return
        val clean = clause.trim()
        if (clean.isEmpty()) return

        appendVoiceTranscriptClause(clean)
        if (isVoiceChatSpeechMuted) return

        if (voiceChatPhase == VoiceChatPhase.THINKING || voiceChatPhase == VoiceChatPhase.TRANSCRIBING) {
            voiceChatPhase = VoiceChatPhase.SPEAKING
            voiceAppContext?.let { applyVoiceAudioRoute(it) }
        }

        val chunkIdx = voiceNextChunkIndex++
        val voiceId = selectedVoicePersona
        val langSnap = language
        val deferred = viewModelScope.async {
            var lastAudio: SynthesizedSpeechAudio? = null
            for (attempt in 0..1) {
                val res = runCatching {
                    sdk.api.synthesizeSpeech(
                        token = token,
                        text = clean,
                        language = langSnap,
                        voice = voiceId,
                        turnId = turnId
                    )
                }.getOrNull()
                if (res != null) {
                    lastAudio = res
                    break
                }
                if (attempt == 0) delay(120L)
            }
            if (lastAudio != null) {
                VoiceSynthesizedChunk.CloudAudio(lastAudio, fallbackText = clean)
            } else {
                VoiceSynthesizedChunk.LocalFallback(clean)
            }
        }
        voiceDeferredChunks[chunkIdx] = deferred
        ensureVoicePlaybackLoopRunning(turnId)
    }

    private fun ensureVoicePlaybackLoopRunning(turnId: String) {
        if (voicePlaybackLoopJob?.isActive == true) return
        voicePlaybackLoopJob = viewModelScope.launch {
            var playIdx = 0
            while (isActive && isVoiceChatActive && activeVoiceTurnId == turnId && !isVoiceChatSpeechMuted) {
                val deferred = voiceDeferredChunks[playIdx]
                if (deferred != null) {
                    val chunk = deferred.await()
                    voiceDeferredChunks.remove(playIdx)
                    playIdx++
                    if (!isVoiceChatActive || activeVoiceTurnId != turnId || isVoiceChatSpeechMuted) break
                    if (voiceChatPhase != VoiceChatPhase.SPEAKING) {
                        voiceChatPhase = VoiceChatPhase.SPEAKING
                    }
                    val appCtx = voiceAppContext
                    val playedOk = when (chunk) {
                        is VoiceSynthesizedChunk.CloudAudio -> {
                            voiceChatModelLabel = chunk.audio.model
                            if (appCtx != null) playSynthesizedAudioBlocking(appCtx, chunk.audio) else false
                        }
                        is VoiceSynthesizedChunk.LocalFallback -> false
                    }
                    if (!playedOk) {
                        val fallbackText = when (chunk) {
                            is VoiceSynthesizedChunk.CloudAudio -> chunk.fallbackText
                            is VoiceSynthesizedChunk.LocalFallback -> chunk.text
                        }
                        speakLocalTtsBlocking(fallbackText)
                    }
                } else if (voiceAllChunksEnqueued && playIdx >= voiceNextChunkIndex) {
                    break
                } else {
                    delay(25L)
                }
            }
            if (isVoiceChatActive &&
                activeVoiceTurnId == turnId &&
                voiceAllChunksEnqueued &&
                (voiceChatPhase == VoiceChatPhase.SPEAKING || voiceChatPhase == VoiceChatPhase.THINKING)
            ) {
                scheduleNextVoiceChatListening()
            }
        }
    }

    private fun handleVoiceReplyCompleted(rawReply: String, turnId: String) {
        if (!isVoiceChatActive || activeVoiceTurnId != turnId) return
        val speechText = MarkdownParser.toSpeechText(rawReply).ifBlank { rawReply.trim() }
        voiceChatAssistantTranscript = speechText
        voiceAllChunksEnqueued = true

        if (isVoiceChatSpeechMuted || (speechText.isBlank() && voiceNextChunkIndex == 0)) {
            scheduleNextVoiceChatListening()
            return
        }

        if (voiceNextChunkIndex == 0 && speechText.isNotBlank()) {
            val truncated = if (speechText.length > 1200) speechText.take(1200) else speechText
            enqueueVoiceSpeechClause(truncated, turnId)
        }

        if (voiceNextChunkIndex > 0) {
            if (voiceChatPhase != VoiceChatPhase.SPEAKING) {
                voiceChatPhase = VoiceChatPhase.SPEAKING
                voiceAppContext?.let { applyVoiceAudioRoute(it) }
            }
            ensureVoicePlaybackLoopRunning(turnId)
        }
    }

    private suspend fun playSynthesizedAudioBlocking(appCtx: Context, audio: SynthesizedSpeechAudio): Boolean {
        val ext = if (audio.mimeType.contains("mpeg", ignoreCase = true) || audio.mimeType.contains("mp3", ignoreCase = true)) {
            "mp3"
        } else {
            "wav"
        }
        val audioFile = withContext(Dispatchers.IO) {
            runCatching {
                val target = File(appCtx.cacheDir, "dc_voice_reply_${System.currentTimeMillis()}.$ext")
                FileOutputStream(target).use { it.write(audio.bytes) }
                target
            }.getOrNull()
        } ?: return false

        if (!isVoiceChatActive || isVoiceChatSpeechMuted || voiceChatPhase != VoiceChatPhase.SPEAKING) {
            runCatching { audioFile.delete() }
            return false
        }

        return suspendCancellableCoroutine { cont ->
            val player = MediaPlayer()
            voiceAudioTempFile = audioFile
            voiceMediaPlayer = player
            fun releasePlayer() {
                runCatching { player.release() }
                if (voiceMediaPlayer === player) voiceMediaPlayer = null
                if (voiceAudioTempFile === audioFile) voiceAudioTempFile = null
                runCatching { audioFile.delete() }
            }
            cont.invokeOnCancellation { releasePlayer() }
            try {
                applyVoiceAudioRoute(appCtx)
                player.setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                player.setDataSource(audioFile.absolutePath)
                player.setOnCompletionListener {
                    releasePlayer()
                    if (cont.isActive) cont.resume(true)
                }
                player.setOnErrorListener { _, _, _ ->
                    releasePlayer()
                    if (cont.isActive) cont.resume(false)
                    true
                }
                player.setOnPreparedListener {
                    if (cont.isActive) {
                        try {
                            it.start()
                        } catch (_: Exception) {
                            releasePlayer()
                            if (cont.isActive) cont.resume(false)
                        }
                    }
                }
                // Decoding/initialization must not block the UI and microphone animation.
                player.prepareAsync()
            } catch (_: Exception) {
                releasePlayer()
                if (cont.isActive) cont.resume(false)
            }
        }
    }

    private suspend fun speakLocalTtsBlocking(speechText: String) {
        if (!isVoiceChatActive || isVoiceChatSpeechMuted) return
        voiceChatModelLabel = ""
        voiceAppContext?.let { applyVoiceAudioRoute(it) }
        val engine = ttsEngine
        if (engine != null && ttsReady) {
            withTimeoutOrNull(18_000L) {
                suspendCancellableCoroutine<Unit> { cont ->
                    ttsCompletionContinuation = cont
                    val locale = if (language == "en") Locale.US else Locale.SIMPLIFIED_CHINESE
                    runCatching { engine.language = locale }
                    val ttsParams = Bundle().apply {
                        putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_VOICE_CALL)
                    }
                    val result = engine.speak(speechText, TextToSpeech.QUEUE_FLUSH, ttsParams, "dc_voice_${System.currentTimeMillis()}")
                    if (result != TextToSpeech.SUCCESS) {
                        if (ttsCompletionContinuation === cont) ttsCompletionContinuation = null
                        if (cont.isActive) cont.resume(Unit)
                    } else {
                        cont.invokeOnCancellation {
                            if (ttsCompletionContinuation === cont) ttsCompletionContinuation = null
                            engine.stop()
                        }
                    }
                }
            }
        } else {
            delay(minOf(2400L, speechText.length * 85L + 350L))
        }
    }

    private fun scheduleVoiceRetry(message: String) {
        voiceChatErrorText = message
        voiceChatPhase = VoiceChatPhase.PAUSED
        voiceResumeJob?.cancel()
        voiceResumeJob = viewModelScope.launch {
            delay(1200L)
            if (isVoiceChatActive && voiceChatPhase == VoiceChatPhase.PAUSED) {
                beginVoiceConversationListening()
            }
        }
    }

    private fun scheduleNextVoiceChatListening() {
        voiceResumeJob?.cancel()
        voiceResumeJob = viewModelScope.launch {
            delay(240L)
            if (isVoiceChatActive && (voiceChatPhase == VoiceChatPhase.SPEAKING || voiceChatPhase == VoiceChatPhase.THINKING)) {
                beginVoiceConversationListening()
            }
        }
    }

    fun uploadCapturedBytes(bytes: ByteArray, fileName: String, mimeType: String) {
        if (bytes.isEmpty() || isUploadingFiles) return
        isUploadingFiles = true
        chatErrorBanner = null
        viewModelScope.launch {
            val draft = UploadAttachmentDraft(fileName = fileName, mimeType = mimeType, bytes = bytes)
            runCatching { sdk.api.uploadFiles(token, listOf(draft)) }
                .onSuccess { res ->
                    isUploadingFiles = false
                    if (res.files.isNotEmpty()) {
                        pendingAttachments = pendingAttachments + res.files
                    } else if (!res.error.isNullOrBlank()) {
                        chatErrorBanner = res.error
                    }
                }
                .onFailure { err ->
                    isUploadingFiles = false
                    chatErrorBanner = err.message
                }
        }
    }

    fun loadSkills() {
        if (token.isBlank()) return
        viewModelScope.launch {
            runCatching { sdk.api.getSkills(token) }
                .onSuccess { skills = it.items }
        }
    }

    fun applySkill(skill: AgentSkillItem) {
        val tag = "@${skill.localizedName(language)}"
        composerText = if (composerText.isBlank()) "$tag " else "$composerText $tag "
    }

    fun compactCurrentSession() {
        val sid = currentSessionId ?: return
        if (isCompactingContext || sid.isBlank()) return
        isCompactingContext = true
        chatErrorBanner = null
        chatStatusBanner = tr(language, "正在压缩对话上下文...", "Compacting conversation context...")
        viewModelScope.launch {
            runCatching { sdk.api.compactSession(token, sid, selectedModelId.ifBlank { null }) }
                .onSuccess { res ->
                    isCompactingContext = false
                    chatStatusBanner = if (res.performed) {
                        tr(language, "上下文已压缩（${res.beforeChars} -> ${res.afterChars} 字符）", "Context compacted (${res.beforeChars} -> ${res.afterChars} chars)")
                    } else {
                        res.error ?: tr(language, "当前上下文已足够精简", "Context is already compact")
                    }
                }
                .onFailure { err ->
                    isCompactingContext = false
                    chatStatusBanner = null
                    chatErrorBanner = err.message
                }
        }
    }

    fun loadArchivedSessions() {
        if (token.isBlank()) return
        viewModelScope.launch {
            runCatching { sdk.api.getArchivedSessions(token, query = sessionSearchQuery, limit = 40) }
                .onSuccess {
                    rawArchivedSessions = it.items
                    regroupSessions()
                }
        }
        viewModelScope.launch {
            runCatching { sdk.api.getConversationListPreferences(token) }
                .onSuccess {
                    conversationPreferences = it.items
                    regroupSessions()
                }
        }
    }

    fun archiveSession(session: AiSessionSummary) {
        conversationPreferences = sdk.withPreferenceArchived(conversationPreferences, "mine", session.id, true)
        regroupSessions()
        viewModelScope.launch {
            runCatching {
                sdk.api.archiveSession(token, session.id)
                runCatching {
                    sdk.api.saveConversationListPreference(
                        token,
                        ConversationListSaveRequest(source = "mine", id = session.id, archived = true)
                    )
                }
            }
                .onSuccess {
                    rawAiSessions = rawAiSessions.filterNot { it.id == session.id }
                    rawCachedAiSessions = rawCachedAiSessions.filterNot { it.id == session.id }
                    sdk.conversationCache.removeAiSession(session.id)
                    regroupSessions()
                    loadArchivedSessions()
                    if (currentSessionId == session.id) {
                        resetActiveChatState(resetShellSurface = false)
                    }
                }
                .onFailure {
                    loadSessions()
                    chatErrorBanner = it.message
                }
        }
    }

    fun unarchiveSession(session: AiSessionSummary) {
        conversationPreferences = sdk.withPreferenceArchived(conversationPreferences, "mine", session.id, false)
        rawArchivedSessions = rawArchivedSessions.filterNot { it.id == session.id }
        regroupSessions()
        viewModelScope.launch {
            runCatching {
                sdk.api.unarchiveSession(token, session.id)
                runCatching {
                    sdk.api.saveConversationListPreference(
                        token,
                        ConversationListSaveRequest(source = "mine", id = session.id, archived = false)
                    )
                }
            }
                .onSuccess {
                    loadSessions()
                    loadArchivedSessions()
                }
                .onFailure {
                    loadArchivedSessions()
                    chatErrorBanner = it.message
                }
        }
    }

    fun togglePinSession(session: AiSessionSummary) {
        val nextPinned = !session.isPinned
        val targetId = session.id
        conversationPreferences = sdk.withPreferencePinned(conversationPreferences, "mine", targetId, nextPinned)
        regroupSessions()
        viewModelScope.launch {
            runCatching {
                sdk.api.saveConversationListPreference(
                    token,
                    ConversationListSaveRequest(source = "mine", id = targetId, pinned = nextPinned)
                )
            }
                .onSuccess { res ->
                    res.item?.let { item ->
                        conversationPreferences = sdk.withPreferenceServerItem(conversationPreferences, item)
                        regroupSessions()
                    }
                    loadSessions()
                }
                .onFailure { loadSessions() }
        }
    }

    fun togglePinDesktopSession(session: DesktopAgentSessionSummary) {
        val (source, id) = sdk.preferenceTargetForDesktop(session.provider, session.id, conversationPreferences)
        val nextPinned = !session.isPinned
        conversationPreferences = sdk.withPreferencePinned(conversationPreferences, source, id, nextPinned)
        regroupSessions()
        viewModelScope.launch {
            runCatching {
                sdk.api.saveConversationListPreference(
                    token,
                    ConversationListSaveRequest(source = source, id = id, pinned = nextPinned)
                )
            }
                .onSuccess { res ->
                    res.item?.let { item ->
                        conversationPreferences = sdk.withPreferenceServerItem(conversationPreferences, item)
                        regroupSessions()
                    }
                    loadSessions()
                }
                .onFailure {
                    loadSessions()
                    chatErrorBanner = it.message
                }
        }
    }

    fun renameSession(session: AiSessionSummary, newTitle: String) {
        val clean = newTitle.trim().take(160)
        if (clean.isEmpty() || token.isBlank()) return
        conversationPreferences = sdk.withPreferenceTitle(conversationPreferences, "mine", session.id, clean)
        regroupSessions()
        viewModelScope.launch {
            runCatching {
                sdk.api.saveConversationListPreference(
                    token,
                    ConversationListSaveRequest(source = "mine", id = session.id, title = clean)
                )
            }
                .onSuccess { res ->
                    res.item?.let { item ->
                        conversationPreferences = sdk.withPreferenceServerItem(conversationPreferences, item)
                        regroupSessions()
                    }
                    loadSessions()
                }
                .onFailure {
                    loadSessions()
                    chatErrorBanner = it.message
                }
        }
    }

    fun movePinnedEntry(entry: SidebarSessionEntry, moveUp: Boolean) {
        val nextOrder = sdk.movePinnedEntryOrder(unifiedSessionGroups, conversationPreferences, entry.stableKey, moveUp)
            ?: return
        commitPinnedOrder(nextOrder)
    }

    fun reorderPinnedEntries(orderedStableKeys: List<String>) {
        val nextOrder = sdk.reorderPinnedEntries(unifiedSessionGroups, conversationPreferences, orderedStableKeys)
            ?: return
        commitPinnedOrder(nextOrder)
    }

    private fun commitPinnedOrder(nextOrder: List<String>) {
        if (nextOrder.size < 2) return
        conversationPreferences = sdk.applyLocalPinOrder(conversationPreferences, "mine", nextOrder)
        regroupSessions()
        viewModelScope.launch {
            runCatching { sdk.api.reorderPinnedConversations(token, source = "mine", order = nextOrder) }
                .onSuccess { res ->
                    res.items?.let { items ->
                        conversationPreferences = items
                        regroupSessions()
                    }
                }
                .onFailure {
                    loadSessions()
                    chatErrorBanner = it.message
                }
        }
    }

    fun canMovePinnedEntry(entry: SidebarSessionEntry, moveUp: Boolean): Boolean =
        sdk.movePinnedEntryOrder(unifiedSessionGroups, conversationPreferences, entry.stableKey, moveUp) != null

    fun togglePinnedCollapsed() {
        val next = !isPinnedCollapsed
        isPinnedCollapsed = next
        sdk.setPinnedSessionsCollapsed(next)
    }

    fun toggleUserMessageExpanded(messageId: String) {
        expandedUserMessageIds = if (messageId in expandedUserMessageIds) {
            expandedUserMessageIds - messageId
        } else {
            expandedUserMessageIds + messageId
        }
    }

    fun exportSession(session: AiSessionSummary) {
        viewModelScope.launch {
            runCatching { sdk.api.exportSessionRawJson(token, session.id) }
                .onSuccess { exportedSessionJson = it }
                .onFailure { chatErrorBanner = it.message }
        }
    }

    fun loadSchedules() {
        if (token.isBlank()) return
        isLoadingSchedules = true
        viewModelScope.launch {
            runCatching { sdk.api.getSchedules(token) }
                .onSuccess {
                    isLoadingSchedules = false
                    schedules = it.items
                }
                .onFailure { isLoadingSchedules = false }
        }
    }

    fun createSchedule(text: String) {
        val clean = text.trim()
        if (clean.isEmpty() || token.isBlank()) return
        viewModelScope.launch {
            val tz = java.util.TimeZone.getDefault().id
            runCatching {
                sdk.api.createSchedule(
                    token = token,
                    request = CreateScheduleRequest(
                        text = clean,
                        sessionId = currentSessionId.orEmpty(),
                        timezone = tz,
                        modelId = selectedModelId.ifBlank { null }
                    )
                )
            }
                .onSuccess { res ->
                    res.item?.let { schedules = listOf(it) + schedules } ?: loadSchedules()
                }
                .onFailure { chatErrorBanner = it.message }
        }
    }

    fun deleteSchedule(schedule: DragonClawScheduleItem) {
        viewModelScope.launch {
            runCatching { sdk.api.deleteSchedule(token, schedule.id) }
                .onSuccess { schedules = schedules.filterNot { it.id == schedule.id } }
                .onFailure { chatErrorBanner = it.message }
        }
    }

    fun loadToolNavState() {
        if (token.isBlank()) return
        viewModelScope.launch {
            runCatching { sdk.api.getFavoriteNav(token) }
                .onSuccess { favoriteToolIds = it.ids }
            runCatching { sdk.api.getRecentNav(token) }
                .onSuccess { recentToolIds = it.ids }
        }
    }

    fun toggleFavoriteTool(toolId: String) {
        val next = favoriteToolIds.toMutableList()
        if (!next.remove(toolId)) next.add(0, toolId)
        favoriteToolIds = next
        viewModelScope.launch {
            runCatching { sdk.api.saveFavoriteNav(token, next) }
                .onSuccess { favoriteToolIds = it.ids }
        }
    }

    fun recordToolOpened(toolId: String) {
        if (token.isBlank()) return
        viewModelScope.launch {
            runCatching { sdk.api.recordRecentNav(token, toolId) }
                .onSuccess { recentToolIds = it.ids }
        }
    }

    fun openMetricsModule() {
        workMode = AppWorkMode.TOOLS
        metricsBackStack = listOf(MetricsRoute.Dashboard)
        showNativeMetrics = true
        ensureMonthLoaded(currentMonth)
    }

    fun pushMetricsRoute(route: MetricsRoute) {
        metricsBackStack = metricsBackStack + route
    }

    fun popMetricsRoute(): Boolean {
        if (metricsBackStack.size > 1) {
            metricsBackStack = metricsBackStack.dropLast(1)
            return true
        }
        if (showNativeMetrics) {
            showNativeMetrics = false
            return true
        }
        return false
    }

    fun ensureMonthLoaded(month: Int, force: Boolean = false) {
        if (token.isBlank()) return
        if (!force && summaryByMonth[month] != null) return
        if (metricsLoadingMonths[month] == true) return
        metricsLoadingMonths[month] = true
        metricsErrorByMonth[month] = null

        viewModelScope.launch {
            runCatching { sdk.api.getSummary(token, month, includeOverall = true) }
                .onSuccess {
                    summaryByMonth[month] = it
                    metricsLoadingMonths[month] = false
                }
                .onFailure {
                    metricsErrorByMonth[month] = it.message
                    metricsLoadingMonths[month] = false
                }
        }
        viewModelScope.launch {
            runCatching { sdk.api.getSnapshots(token, month, limit = 20) }
                .onSuccess { snapshotsByMonth[month] = it.items }
        }
    }

    private fun queryFileName(resolver: ContentResolver, uri: Uri): String? {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0) return cursor.getString(idx)
            }
        }
        return uri.lastPathSegment
    }
}
