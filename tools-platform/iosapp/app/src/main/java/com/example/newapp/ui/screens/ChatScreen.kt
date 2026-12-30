package com.example.newapp.ui.screens

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.withFrameNanos
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.VolumeOff
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.newapp.R
import com.example.newapp.shared.model.AgentSkillItem
import com.example.newapp.shared.model.ChatAttachment
import com.example.newapp.shared.model.ChatMessage
import com.example.newapp.shared.model.ParsedRecordingReply
import com.example.newapp.shared.model.PendingApproval
import com.example.newapp.shared.model.RecordingTranscriptLine
import com.example.newapp.shared.model.SharedMessageComment
import com.example.newapp.shared.model.SharedMessageComments
import com.example.newapp.shared.model.ToolCallTrace
import com.example.newapp.shared.util.DragonClawHelpers
import com.example.newapp.shared.util.MarkdownParser
import com.example.newapp.shared.util.VoicePersonaCatalog
import com.example.newapp.shared.util.MdBlock
import com.example.newapp.shared.util.MdBlockKind
import com.example.newapp.shared.util.MdSpan
import com.example.newapp.shared.util.MdSpanKind
import com.example.newapp.shared.util.SelectableTextSegment
import com.example.newapp.shared.util.SelectedTextFormatter
import com.example.newapp.state.DragonClawViewModel
import com.example.newapp.ui.components.SharedAuthorLabel
import com.example.newapp.state.VoiceAudioRoute
import com.example.newapp.state.VoiceChatPhase
import com.example.newapp.ui.components.AndroidPlatformAssetDownloader
import com.example.newapp.ui.components.AuthenticatedAudioPlayerCard
import com.example.newapp.ui.components.AuthenticatedRemoteImageCard
import com.example.newapp.ui.components.ChatAttachmentGallery
import com.example.newapp.ui.components.ChatStackedImageDeck
import com.example.newapp.ui.components.DragonClawBackdrop
import com.example.newapp.ui.components.ImageLightboxDialog
import com.example.newapp.ui.components.LightboxImageItem
import com.example.newapp.ui.components.LightboxPayload
import com.example.newapp.ui.components.LiquidGlassSurface
import com.example.newapp.ui.theme.DragonClawPalette
import com.example.newapp.ui.theme.LocalDragonClawPalette
import com.example.newapp.ui.theme.tr
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.flow.collectLatest
import java.io.File
import java.util.UUID
import kotlin.math.PI
import kotlin.math.sin

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(vm: DragonClawViewModel) {
    val palette = LocalDragonClawPalette.current
    val lang = vm.language
    val context = LocalContext.current
    val listState = remember(vm.chatOpenScrollGeneration) { LazyListState() }
    var showModelMenu by remember { mutableStateOf(false) }
    var showPlusMenu by remember { mutableStateOf(false) }
    var showSkillsDialog by remember { mutableStateOf(false) }
    var skillSearch by remember { mutableStateOf("") }
    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }
    var pendingVoiceChatOnPermission by remember { mutableStateOf(false) }
    var lightboxPayload by remember { mutableStateOf<LightboxPayload?>(null) }
    val sharedCommentSession = vm.currentSessionId.takeIf { vm.activeDesktopSession == null && vm.sharing.isShared(it) }
    var sharedComments by remember(sharedCommentSession) { mutableStateOf<SharedMessageComments?>(null) }
    var expandedCommentId by remember(sharedCommentSession) { mutableStateOf<String?>(null) }
    var commentAnchor by remember(sharedCommentSession) { mutableStateOf<String?>(null) }
    LaunchedEffect(sharedCommentSession) {
        val session = sharedCommentSession ?: return@LaunchedEffect
        while (isActive) {
            runCatching { vm.sdk.api.getSharedMessageComments(vm.token, session) }
                .onSuccess { if (vm.currentSessionId == session) sharedComments = it }
            delay(12_000)
        }
    }
    commentAnchor?.let { anchor ->
        val session = sharedCommentSession ?: return@let
        SharedCommentDialog(
            language = lang,
            onDismiss = { commentAnchor = null },
            onSend = { body ->
                vm.sdk.api.addSharedMessageComment(vm.token, session, anchor, body)
                val refreshed = runCatching { vm.sdk.api.getSharedMessageComments(vm.token, session) }.getOrNull()
                if (vm.currentSessionId == session && refreshed != null) sharedComments = refreshed
            }
        )
    }

    val filePickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            vm.uploadUris(context.contentResolver, uris)
        }
    }

    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia(5)
    ) { uris ->
        if (uris.isNotEmpty()) {
            vm.uploadUris(context.contentResolver, uris)
        }
    }

    val cameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture()
    ) { success ->
        val uri = pendingCameraUri
        pendingCameraUri = null
        if (success && uri != null) {
            vm.uploadUris(context.contentResolver, listOf(uri))
        }
    }

    val audioPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        val launchVoiceChat = pendingVoiceChatOnPermission
        pendingVoiceChatOnPermission = false
        if (granted) {
            if (launchVoiceChat) {
                vm.startVoiceConversation(context)
            } else {
                vm.startVoiceRecording(context)
            }
        } else {
            vm.chatErrorBanner = tr(lang, "请在系统设置中允许麦克风权限以使用语音输入", "Microphone permission is required")
        }
    }

    fun triggerVoiceRecording(voiceChat: Boolean = false) {
        val granted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) {
            if (voiceChat) {
                vm.startVoiceConversation(context)
            } else {
                vm.startVoiceRecording(context)
            }
        } else {
            pendingVoiceChatOnPermission = voiceChat
            audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    fun launchCameraCapture() {
        runCatching {
            val dir = File(context.cacheDir, "camera").apply { mkdirs() }
            val photo = File(dir, "capture_${UUID.randomUUID()}.jpg")
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", photo)
            pendingCameraUri = uri
            cameraLauncher.launch(uri)
        }.onFailure {
            vm.chatErrorBanner = tr(lang, "无法打开相机：${it.message ?: ""}", "Unable to open camera")
        }
    }

    val jumpScope = rememberCoroutineScope()
    val clipAudio = remember(context, jumpScope) { SettingsAudioPlayer(context.applicationContext, jumpScope) }
    var speakerTagTarget by remember { mutableStateOf<Pair<String, RecordingTranscriptLine>?>(null) }
    var confirmClearDesktopDraft by remember { mutableStateOf(false) }
    val clipboardManager = LocalClipboardManager.current
    if (confirmClearDesktopDraft) {
        val preview = vm.desktopDraftConflict?.draft?.text.orEmpty()
        AlertDialog(
            onDismissRequest = { confirmClearDesktopDraft = false },
            containerColor = palette.cardSurface,
            title = { Text(tr(lang, "清空桌面草稿并发送？", "Clear desktop draft and send?"), color = palette.inkPrimary, fontSize = 16.sp) },
            text = {
                Text(
                    tr(
                        lang,
                        "这段内容会从桌面输入框删除，不能恢复：\n\n$preview",
                        "This text will be deleted from the desktop input and cannot be restored:\n\n$preview"
                    ),
                    color = palette.inkSecondary,
                    fontSize = 13.sp
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmClearDesktopDraft = false
                    vm.resolveDesktopDraftConflict("clear")
                }) {
                    Text(tr(lang, "清空并发送", "Clear & Send"), color = palette.danger, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmClearDesktopDraft = false }) {
                    Text(tr(lang, "取消", "Cancel"), color = palette.inkMuted)
                }
            }
        )
    }
    LaunchedEffect(vm.currentSessionId) { clipAudio.stop() }
    DisposableEffect(Unit) { onDispose { clipAudio.stop() } }
    speakerTagTarget?.let { (recId, line) ->
        ChatRecordingSpeakerDialog(
            vm = vm,
            audio = clipAudio,
            recordingId = recId,
            line = line,
            onDismiss = { speakerTagTarget = null },
            onSaved = { message ->
                speakerTagTarget = null
                clipAudio.stop()
                vm.showTransientStatusBanner(message)
                vm.refreshActiveSessionMessagesQuietly()
            }
        )
    }
    var lastAnchoredSessionGen by remember { mutableIntStateOf(-1) }
    var initialOpenSettled by remember(vm.chatOpenScrollGeneration) { mutableStateOf(false) }
    var lastMessageCount by remember { mutableIntStateOf(0) }
    var lastHeadMessageId by remember { mutableStateOf<String?>(null) }
    var savedAnchorMsgId by remember { mutableStateOf<String?>(null) }
    var savedAnchorOffsetPx by remember { mutableIntStateOf(0) }

    val isWaitingForAiReply = (vm.isStreaming || (vm.activeDesktopBusy && vm.activeDesktopSession != null)) &&
        (vm.messages.isEmpty() || vm.messages.last().isUser ||
         (vm.messages.last().role != "user" && vm.messages.last().content.isBlank() && vm.messages.last().toolCalls.isEmpty() && vm.messages.last().thinking.isNullOrBlank()))

    LaunchedEffect(isWaitingForAiReply) {
        if (isWaitingForAiReply && vm.messages.isNotEmpty()) {
            val headerCount = if (vm.hasMoreOlderMessages || vm.isLoadingOlderMessages) 1 else 0
            val targetIndex = (headerCount + vm.messages.size).coerceAtLeast(0)
            listState.scrollToItem(targetIndex, 100_000)
        }
    }

    // 1. Instant non-animated anchor to latest message when opening a conversation
    LaunchedEffect(vm.chatOpenScrollGeneration, vm.messages.size) {
        if (vm.chatOpenScrollGeneration != lastAnchoredSessionGen && vm.messages.isNotEmpty()) {
            initialOpenSettled = false
            val headerCount = if (vm.hasMoreOlderMessages || vm.isLoadingOlderMessages) 1 else 0
            val targetIndex = (headerCount + vm.messages.lastIndex).coerceAtLeast(0)
            listState.scrollToItem(targetIndex, 100_000)
            withFrameNanos { }
            if (!listState.isScrollInProgress && vm.messages.isNotEmpty()) {
                val updatedHeaderCount = if (vm.hasMoreOlderMessages || vm.isLoadingOlderMessages) 1 else 0
                val updatedTargetIndex = (updatedHeaderCount + vm.messages.lastIndex).coerceAtLeast(0)
                listState.scrollToItem(updatedTargetIndex, 100_000)
            }
            lastAnchoredSessionGen = vm.chatOpenScrollGeneration
            lastHeadMessageId = vm.messages.firstOrNull()?.id
            lastMessageCount = vm.messages.size
        } else if (vm.messages.isEmpty()) {
            initialOpenSettled = false
            lastHeadMessageId = null
            lastMessageCount = 0
        }
    }

    // 1b. Re-anchor once after async item measurements settle, then unlock upward pagination
    LaunchedEffect(lastAnchoredSessionGen) {
        if (lastAnchoredSessionGen >= 0) {
            initialOpenSettled = false
            delay(180)
            if (!listState.isScrollInProgress &&
                lastAnchoredSessionGen == vm.chatOpenScrollGeneration &&
                vm.messages.isNotEmpty()
            ) {
                val headerCount = if (vm.hasMoreOlderMessages || vm.isLoadingOlderMessages) 1 else 0
                val targetIndex = (headerCount + vm.messages.lastIndex).coerceAtLeast(0)
                listState.scrollToItem(targetIndex, 100_000)
            }
            delay(170)
            if (lastAnchoredSessionGen == vm.chatOpenScrollGeneration) {
                initialOpenSettled = true
            }
        }
    }

    // 2. Preserve scroll offset when older messages prepend; auto-follow tail only when near bottom
    LaunchedEffect(vm.messages.firstOrNull()?.id, vm.messages.size, vm.messages.lastOrNull()?.content) {
        val currentIds = vm.messages.map { it.id }
        val newHeadId = currentIds.firstOrNull()
        val headerCount = if (vm.hasMoreOlderMessages || vm.isLoadingOlderMessages) 1 else 0
        val anchorId = savedAnchorMsgId

        if (anchorId != null && newHeadId != lastHeadMessageId) {
            val newMsgIndex = currentIds.indexOf(anchorId)
            if (newMsgIndex >= 0) {
                listState.scrollToItem(headerCount + newMsgIndex, savedAnchorOffsetPx)
            }
            savedAnchorMsgId = null
            lastHeadMessageId = newHeadId
            lastMessageCount = currentIds.size
            return@LaunchedEffect
        }

        val wasAppendedOrStreamed = vm.messages.isNotEmpty() &&
            lastAnchoredSessionGen == vm.chatOpenScrollGeneration &&
            (currentIds.size >= lastMessageCount || newHeadId == lastHeadMessageId)

        if (wasAppendedOrStreamed) {
            val totalCount = listState.layoutInfo.totalItemsCount
            val lastVisible = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            val isNearBottom = totalCount == 0 || lastVisible >= (totalCount - 4)
            val tailJustChanged = currentIds.size > lastMessageCount && vm.messages.lastOrNull()?.isUser == true
            if (isNearBottom || tailJustChanged) {
                val targetIndex = (headerCount + vm.messages.lastIndex).coerceAtLeast(0)
                listState.scrollToItem(targetIndex, 100_000)
            }
        }
        lastHeadMessageId = newHeadId
        lastMessageCount = currentIds.size
    }

    // 3. Progressive upward loading when user scrolls near top of message history
    LaunchedEffect(listState) {
        snapshotFlow {
            val firstIdx = listState.firstVisibleItemIndex
            val total = listState.layoutInfo.totalItemsCount
            val eligible = initialOpenSettled &&
                lastAnchoredSessionGen == vm.chatOpenScrollGeneration &&
                vm.hasMoreOlderMessages &&
                !vm.isLoadingOlderMessages &&
                !vm.isLoadingSessionMessages &&
                vm.messages.size >= 4
            Triple(firstIdx, total, eligible)
        }.collectLatest { (firstIdx, total, eligible) ->
            if (eligible && total > 0 && firstIdx <= 1) {
                val firstMsgItem = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key != "__older_history_header__" }
                savedAnchorMsgId = firstMsgItem?.key as? String
                savedAnchorOffsetPx = if (firstMsgItem != null && firstMsgItem.index == listState.firstVisibleItemIndex) {
                    listState.firstVisibleItemScrollOffset
                } else {
                    (-(firstMsgItem?.offset ?: 0)).coerceAtLeast(0)
                }
                vm.loadOlderMessages()
            }
        }
    }

    val starterPrompts = remember(vm.suggestions, lang) {
        DragonClawHelpers.filterStarterPrompts(
            suggestions = vm.suggestions,
            language = lang,
            limit = 3
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .navigationBarsPadding()
            .imePadding()
    ) {
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            if (vm.messages.isEmpty() && vm.isLoadingSessionMessages) {
                ChatShimmerSkeleton(modifier = Modifier.fillMaxSize().padding(horizontal = 14.dp, vertical = 18.dp))
            } else if (vm.messages.isEmpty()) {
                BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
                    val viewportHeight = maxHeight
                    Column(
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = viewportHeight)
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 18.dp, vertical = 16.dp)
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            LiquidGlassSurface(
                                shape = CircleShape,
                                elevation = 8.dp,
                                modifier = Modifier.size(80.dp)
                            ) {
                                Image(
                                    painter = painterResource(id = R.drawable.dragon_claw_avatar),
                                    contentDescription = "Dragon Claw",
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .padding(6.dp)
                                        .clip(CircleShape)
                                )
                            }
                            Spacer(Modifier.height(14.dp))
                            Text(
                                text = tr(lang, "Dragon Claw，让想法落地", "Dragon Claw, from idea to done"),
                                color = palette.inkPrimary,
                                fontSize = 20.sp,
                                fontWeight = FontWeight.Bold,
                                textAlign = TextAlign.Center
                            )
                            Spacer(Modifier.height(5.dp))
                            Text(
                                text = vm.identity.localizedSlogan(lang),
                                color = palette.inkMuted,
                                fontSize = 12.sp,
                                textAlign = TextAlign.Center
                            )
                        }

                        if (starterPrompts.isNotEmpty()) {
                            Spacer(Modifier.height(24.dp))
                            Column(
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = tr(lang, "快速提问", "Suggested Prompts"),
                                    color = palette.inkMuted,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp)
                                )

                                starterPrompts.forEach { prompt ->
                                    LiquidGlassSurface(
                                        shape = RoundedCornerShape(15.dp),
                                        elevation = 4.dp,
                                        onClick = { vm.sendPrompt(prompt) },
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            modifier = Modifier.padding(horizontal = 13.dp, vertical = 10.dp)
                                        ) {
                                            Icon(Icons.Rounded.AutoAwesome, contentDescription = null, tint = palette.accentStrong, modifier = Modifier.size(15.dp))
                                            Spacer(Modifier.width(9.dp))
                                            Text(
                                                text = prompt,
                                                color = palette.inkPrimary,
                                                fontSize = 12.5.sp,
                                                lineHeight = 18.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                                modifier = Modifier.weight(1f)
                                            )
                                            Icon(Icons.Rounded.NorthEast, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(14.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            } else {
                LazyColumn(
                    state = listState,
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    if (vm.hasMoreOlderMessages || vm.isLoadingOlderMessages) {
                        item(key = "__older_history_header__") {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 4.dp)
                            ) {
                                if (vm.isLoadingOlderMessages) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        CircularProgressIndicator(strokeWidth = 1.8.dp, color = palette.accentStrong, modifier = Modifier.size(14.dp))
                                        Text(
                                            text = tr(lang, "正在加载更早消息...", "Loading earlier messages..."),
                                            color = palette.inkMuted,
                                            fontSize = 11.5.sp
                                        )
                                    }
                                } else {
                                    TextButton(onClick = {
                                        val firstMsgItem = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key != "__older_history_header__" }
                                        savedAnchorMsgId = firstMsgItem?.key as? String
                                        savedAnchorOffsetPx = if (firstMsgItem != null && firstMsgItem.index == listState.firstVisibleItemIndex) {
                                            listState.firstVisibleItemScrollOffset
                                        } else {
                                            (-(firstMsgItem?.offset ?: 0)).coerceAtLeast(0)
                                        }
                                        vm.loadOlderMessages()
                                    }) {
                                        Text(
                                            text = tr(lang, "加载更早消息", "Load earlier messages"),
                                            color = palette.accentStrong,
                                            fontSize = 12.sp
                                        )
                                    }
                                }
                            }
                        }
                    }
                    if (vm.isLoadingSessionMessages) {
                        item {
                            ChatShimmerSkeleton(modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp))
                        }
                    }
                    val sharedThread = vm.activeDesktopSession == null && vm.sharing.isShared(vm.currentSessionId)
                    items(vm.messages.size, key = { idx -> vm.messages[idx].id }) { idx ->
                        val msg = vm.messages[idx]
                        val isActiveDesktopLastTurn = vm.activeDesktopSession != null &&
                            vm.activeDesktopBusy &&
                            idx == vm.messages.lastIndex &&
                            !msg.isUser
                        val recordingId = if (vm.activeDesktopSession == null && !msg.isUser && idx > 0 && vm.messages[idx - 1].isUser) {
                            DragonClawHelpers.extractRecordingIdFromMessage(vm.messages[idx - 1])
                        } else null
                        // 共享对话：每条消息标注发送账号（别人的提问 / 别人的 AI 回答 / 我）
                        Column(Modifier.fillMaxWidth()) {
                        if (sharedThread) SharedAuthorLabel(msg, isSharedThread = true, me = vm.username, language = lang)
                        ChatBubbleItem(
                            message = msg,
                            token = vm.token,
                            baseUrl = vm.baseUrl,
                            language = lang,
                            recordingId = recordingId,
                            clipAudio = clipAudio,
                            senderLabel = if (!msg.isUser) vm.activeDesktopSession?.providerDisplayName() else null,
                            suppressActionFooter = isActiveDesktopLastTurn,
                            showTurnWorkingIndicator = isActiveDesktopLastTurn,
                            isUserExpanded = msg.id in vm.expandedUserMessageIds,
                            onToggleUserExpanded = { vm.toggleUserMessageExpanded(msg.id) },
                            isSpeaking = vm.speakingMessageId == msg.id,
                            isLoadingSpeech = vm.loadingSpeechMessageId == msg.id,
                            onToggleSpeak = if (msg.content.isNotBlank()) ({ vm.toggleSpeakMessage(context, msg) }) else null,
                            onTapRecordingSpeaker = { recId, line ->
                                clipAudio.stop()
                                speakerTagTarget = recId to line
                            },
                            onRecordingClipError = { err ->
                                vm.chatErrorBanner = err
                            },
                            onRetry = { vm.retryLastPrompt() },
                            onResolveApproval = { ap, decision, scope ->
                                vm.submitApproval(
                                    messageId = msg.id,
                                    approval = ap,
                                    decision = decision,
                                    scope = scope
                                )
                            },
                            onOpenLightbox = { items, index ->
                                lightboxPayload = LightboxPayload(
                                    items = items,
                                    initialIndex = index,
                                    token = vm.token
                                )
                            }
                        )
                        sharedComments?.let { comments ->
                            comments.anchorFor(msg.id)?.let { anchor ->
                                SharedMessageCommentRow(
                                    comments = comments.commentsFor(msg.id),
                                    rightAligned = msg.isUser,
                                    expandedId = expandedCommentId,
                                    language = lang,
                                    onToggle = { id -> expandedCommentId = if (expandedCommentId == id) null else id },
                                    onAdd = { commentAnchor = anchor }
                                )
                            }
                        }
                        }
                    }
                    if (isWaitingForAiReply) {
                        item(key = "__assistant_thinking__") {
                            AssistantThinkingBubbleItem(
                                senderLabel = vm.activeDesktopSession?.providerDisplayName() ?: "Dragon Claw",
                                palette = palette,
                                language = lang
                            )
                        }
                    }
                }
            }

            // Jump back to the newest message after scrolling up through history.
            val showJumpToLatest by remember(listState) {
                derivedStateOf {
                    val info = listState.layoutInfo
                    val last = info.visibleItemsInfo.lastOrNull()
                    when {
                        last == null || !listState.canScrollForward -> false
                        last.index < info.totalItemsCount - 1 -> true
                        // A single long reply: measure how much of it is still below the fold.
                        else -> last.offset + last.size - info.viewportEndOffset > info.viewportSize.height / 2
                    }
                }
            }
            androidx.compose.animation.AnimatedVisibility(
                visible = showJumpToLatest && vm.messages.isNotEmpty(),
                enter = androidx.compose.animation.fadeIn() + androidx.compose.animation.scaleIn(initialScale = 0.8f),
                exit = androidx.compose.animation.fadeOut() + androidx.compose.animation.scaleOut(targetScale = 0.8f),
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = 10.dp)
            ) {
                // Solid, not glass: it has to stay legible on top of message text.
                Surface(
                    onClick = {
                        jumpScope.launch {
                            val last = (listState.layoutInfo.totalItemsCount - 1).coerceAtLeast(0)
                            // Long threads: snap close first so the animated part stays short.
                            if (last - listState.firstVisibleItemIndex > 12) listState.scrollToItem((last - 4).coerceAtLeast(0))
                            listState.animateScrollToItem(last, 100_000)
                        }
                    },
                    shape = CircleShape,
                    color = palette.accentStrong,
                    shadowElevation = 6.dp,
                    modifier = Modifier.size(40.dp)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Rounded.KeyboardArrowDown,
                            contentDescription = tr(lang, "回到最新消息", "Jump to latest"),
                            tint = Color.White,
                            modifier = Modifier.size(24.dp)
                        )
                    }
                }
            }

            if (showPlusMenu) {
                // Dismiss popup cleanly without passing taps through to messages or home suggestions
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            onClick = { showPlusMenu = false }
                        )
                )
            }
        }

        // Floating Liquid Glass Composer Bar
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            contentAlignment = Alignment.BottomStart
        ) {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                vm.activeDesktopSession?.let { desktop ->
                    LiquidGlassSurface(
                        shape = CircleShape,
                        elevation = 2.dp,
                        consumeTouches = true,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .clip(CircleShape)
                                    .background(palette.accent.copy(alpha = 0.16f))
                                    .padding(horizontal = 8.dp, vertical = 2.dp)
                            ) {
                                Text(
                                    text = desktop.providerDisplayName(),
                                    color = palette.accentStrong,
                                    fontSize = 10.5.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            Spacer(Modifier.width(8.dp))
                            Text(
                                text = desktop.displayTitle(lang),
                                color = palette.inkPrimary,
                                fontSize = 12.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            if (vm.activeDesktopBusy) {
                                CircularProgressIndicator(strokeWidth = 2.dp, color = palette.accentStrong, modifier = Modifier.size(12.dp))
                                Spacer(Modifier.width(5.dp))
                                Text(tr(lang, "运行中", "Running"), color = palette.accentStrong, fontSize = 11.sp)
                            } else if (!vm.activeDesktopCanSend) {
                                Text(tr(lang, "只读", "Read-only"), color = palette.inkMuted, fontSize = 11.sp)
                            }
                        }
                    }
                }

                if (vm.activeDesktopSession != null && (vm.activeDesktopBusy && vm.activeDesktopCanSteer || vm.desktopQueue.isNotEmpty())) {
                    LiquidGlassSurface(
                        shape = RoundedCornerShape(16.dp),
                        tint = palette.accent,
                        tintAlpha = 0.08f,
                        elevation = 2.dp,
                        consumeTouches = true,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                        ) {
                            if (vm.activeDesktopBusy && vm.activeDesktopCanSteer) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text(
                                        text = tr(lang, "运行中发送方式", "While running"),
                                        color = palette.inkSecondary,
                                        fontSize = 11.sp,
                                        modifier = Modifier.weight(1f)
                                    )
                                    listOf(
                                        "queue" to tr(lang, "排队", "Queue"),
                                        "steer" to tr(lang, "引导", "Steer")
                                    ).forEach { (modeKey, modeLabel) ->
                                        val selected = vm.desktopBusyMode == modeKey
                                        Box(
                                            modifier = Modifier
                                                .clip(CircleShape)
                                                .background(if (selected) palette.accentStrong else palette.chipSurface)
                                                .clickable { vm.desktopBusyMode = modeKey }
                                                .padding(horizontal = 10.dp, vertical = 4.dp)
                                        ) {
                                            Text(
                                                text = modeLabel,
                                                color = if (selected) Color.White else palette.inkSecondary,
                                                fontSize = 10.5.sp,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        }
                                    }
                                }
                            }
                            vm.desktopQueue.forEach { qItem ->
                                val badgeText = when (qItem.status) {
                                    "sending" -> tr(lang, "投递中", "Sending")
                                    "failed" -> tr(lang, "未发送", "Failed")
                                    else -> tr(lang, "排队中", "Queued")
                                }
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text(
                                        text = badgeText,
                                        color = if (qItem.status == "failed") palette.danger else palette.accentStrong,
                                        fontSize = 10.5.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                    Text(
                                        text = qItem.text,
                                        color = palette.inkPrimary,
                                        fontSize = 11.5.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                    if (qItem.status != "sending") {
                                        Icon(
                                            imageVector = Icons.Rounded.Close,
                                            contentDescription = tr(lang, "取消排队", "Cancel queued"),
                                            tint = palette.inkMuted,
                                            modifier = Modifier
                                                .size(16.dp)
                                                .clickable { vm.cancelQueuedDesktopPrompt(qItem.requestId) }
                                        )
                                    }
                                }
                            }
                        }
                    }
                } else if (vm.activeDesktopSession == null && vm.regularQueue.isNotEmpty()) {
                    LiquidGlassSurface(
                        shape = RoundedCornerShape(16.dp),
                        tint = palette.accent,
                        tintAlpha = 0.08f,
                        elevation = 2.dp,
                        consumeTouches = true,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(5.dp),
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = tr(lang, "消息队列 (${vm.regularQueue.size}) · 当前回复完成后自动发送", "Queued (${vm.regularQueue.size}) · Auto-sends next"),
                                    color = palette.accentStrong,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.weight(1f)
                                )
                                if (!vm.isStreaming) {
                                    Text(
                                        text = tr(lang, "立即发送", "Send now"),
                                        color = palette.accentStrong,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier
                                            .clip(CircleShape)
                                            .clickable { vm.flushRegularQueueIfIdle() }
                                            .padding(horizontal = 6.dp, vertical = 2.dp)
                                    )
                                }
                            }
                            vm.regularQueue.forEachIndexed { idx, qItem ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text(
                                        text = "#${idx + 1}",
                                        color = palette.inkMuted,
                                        fontSize = 10.5.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                    Text(
                                        text = qItem.displayText,
                                        color = palette.inkPrimary,
                                        fontSize = 11.5.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                    Icon(
                                        imageVector = Icons.Rounded.Close,
                                        contentDescription = tr(lang, "取消排队", "Cancel queued"),
                                        tint = palette.inkMuted,
                                        modifier = Modifier
                                            .size(16.dp)
                                            .clickable { vm.cancelQueuedRegularPrompt(qItem.id) }
                                    )
                                }
                            }
                        }
                    }
                }

                vm.lostDesktopDraftText?.takeIf { it.isNotBlank() }?.let { lost ->
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = palette.cardSurface.copy(alpha = 0.95f),
                        border = BorderStroke(0.8.dp, palette.warning.copy(alpha = 0.45f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(12.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Rounded.Description, contentDescription = null, tint = palette.warning, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    tr(lang, "桌面原草稿没能自动放回，已为你保留原文：", "Could not restore the desktop draft; original text preserved:"),
                                    color = palette.inkPrimary,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.weight(1f)
                                )
                                IconButton(onClick = { vm.lostDesktopDraftText = null }, modifier = Modifier.size(28.dp)) {
                                    Icon(Icons.Rounded.Close, contentDescription = "Close", tint = palette.inkSecondary, modifier = Modifier.size(15.dp))
                                }
                            }
                            SelectionContainer {
                                Text(lost, color = palette.inkSecondary, fontSize = 12.sp, maxLines = 4, overflow = TextOverflow.Ellipsis)
                            }
                            Surface(
                                shape = CircleShape,
                                color = palette.accent.copy(alpha = 0.14f),
                                onClick = {
                                    clipboardManager.setText(AnnotatedString(lost))
                                    vm.showTransientStatusBanner(tr(lang, "已复制原草稿内容", "Copied original draft"))
                                }
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                                ) {
                                    Icon(Icons.Rounded.ContentCopy, contentDescription = null, tint = palette.accentStrong, modifier = Modifier.size(13.dp))
                                    Text(tr(lang, "复制原草稿", "Copy draft"), color = palette.accentStrong, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }
                }

                vm.desktopDraftConflict?.let { conflict ->
                    val draft = conflict.draft
                    val place = when {
                        conflict.isSameSession -> tr(lang, "当前对话", "this conversation")
                        draft.title.isNotBlank() -> tr(lang, "「${draft.title}」对话", "\"${draft.title}\"")
                        else -> tr(lang, "输入框", "the composer")
                    }
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = palette.cardSurface.copy(alpha = 0.95f),
                        border = BorderStroke(0.8.dp, palette.warning.copy(alpha = 0.45f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(12.dp)) {
                            Row(verticalAlignment = Alignment.Top) {
                                Icon(Icons.Rounded.EditNote, contentDescription = null, tint = palette.warning, modifier = Modifier.size(17.dp).padding(top = 1.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    tr(
                                        lang,
                                        "你这条还没发送。${conflict.appDisplayName} 的${place}里有未发出的内容：",
                                        "Not sent yet. ${conflict.appDisplayName} still holds unsent text in $place:"
                                    ),
                                    color = palette.inkPrimary,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.weight(1f)
                                )
                                IconButton(onClick = { vm.dismissDesktopDraftConflict() }, modifier = Modifier.size(28.dp)) {
                                    Icon(Icons.Rounded.Close, contentDescription = "Close", tint = palette.inkSecondary, modifier = Modifier.size(15.dp))
                                }
                            }

                            if (draft.text.isNotBlank()) {
                                Surface(
                                    shape = RoundedCornerShape(10.dp),
                                    color = palette.chipSurface.copy(alpha = 0.7f),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.Top,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp)
                                    ) {
                                        SelectionContainer(modifier = Modifier.weight(1f)) {
                                            Text(draft.text, color = palette.inkSecondary, fontSize = 12.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
                                        }
                                        IconButton(
                                            onClick = {
                                                clipboardManager.setText(AnnotatedString(draft.text))
                                                vm.showTransientStatusBanner(tr(lang, "已复制桌面草稿", "Copied desktop draft"))
                                            },
                                            modifier = Modifier.size(26.dp)
                                        ) {
                                            Icon(Icons.Rounded.ContentCopy, contentDescription = "Copy", tint = palette.inkMuted, modifier = Modifier.size(14.dp))
                                        }
                                    }
                                }
                            }

                            if (!draft.readonly || draft.movable) {
                                Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                                    if (!draft.readonly) {
                                        Button(
                                            onClick = { vm.resolveDesktopDraftConflict("send") },
                                            shape = RoundedCornerShape(10.dp),
                                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentStrong),
                                            contentPadding = PaddingValues(vertical = 8.dp, horizontal = 12.dp),
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text(
                                                if (conflict.isSameSession) tr(lang, "先发送它，我这条排队", "Send it first, queue mine")
                                                else tr(lang, "先发送它，再发我这条", "Send it first, then mine"),
                                                color = Color.White,
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        }
                                    }
                                    if (draft.movable) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                                            Surface(
                                                shape = RoundedCornerShape(10.dp),
                                                color = palette.chipSurface,
                                                onClick = { vm.resolveDesktopDraftConflict("aside") },
                                                modifier = Modifier.weight(1f)
                                            ) {
                                                Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(vertical = 9.dp, horizontal = 6.dp)) {
                                                    Text(tr(lang, "先发我这条，它放回去", "Send mine, keep it"), color = palette.inkPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                }
                                            }
                                            Surface(
                                                shape = RoundedCornerShape(10.dp),
                                                color = palette.danger.copy(alpha = 0.12f),
                                                onClick = { confirmClearDesktopDraft = true },
                                                modifier = Modifier.weight(1f)
                                            ) {
                                                Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(vertical = 9.dp, horizontal = 6.dp)) {
                                                    Text(tr(lang, "清空它，发我这条", "Clear & send mine"), color = palette.danger, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                }
                                            }
                                        }
                                    }
                                }
                            } else {
                                Text(tr(lang, "请先在桌面上处理这段内容。", "Please handle it on the desktop first."), color = palette.inkMuted, fontSize = 11.5.sp)
                            }
                        }
                    }
                }

                vm.chatErrorBanner?.let { err ->
                    LiquidGlassSurface(
                        shape = RoundedCornerShape(16.dp),
                        tint = palette.danger,
                        tintAlpha = 0.14f,
                        elevation = 3.dp,
                        consumeTouches = true,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(start = 12.dp, end = 6.dp, top = 8.dp, bottom = 8.dp)
                        ) {
                            Icon(Icons.Rounded.Error, contentDescription = null, tint = palette.danger, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(DragonClawHelpers.readableProviderFailure(err, lang), color = palette.danger, fontSize = 12.sp,
                                maxLines = 4, modifier = Modifier.weight(1f))
                            IconButton(onClick = { vm.chatErrorBanner = null }, modifier = Modifier.size(36.dp)) {
                                Icon(Icons.Rounded.Close, contentDescription = tr(lang, "关闭错误提示", "Dismiss error"), tint = palette.inkSecondary, modifier = Modifier.size(16.dp))
                            }
                        }
                    }
                }

                vm.chatStatusBanner?.let { status ->
                    LiquidGlassSurface(
                        shape = CircleShape,
                        tint = palette.accent,
                        tintAlpha = 0.14f,
                        elevation = 3.dp,
                        consumeTouches = true,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        val isPendingStatus = status.endsWith("...") || status.endsWith("…")
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp)
                        ) {
                            if (isPendingStatus) {
                                CircularProgressIndicator(strokeWidth = 1.8.dp, color = palette.accentStrong, modifier = Modifier.size(13.dp))
                            } else {
                                Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = palette.accentStrong, modifier = Modifier.size(15.dp))
                            }
                            Spacer(Modifier.width(8.dp))
                            Text(status, color = palette.accentStrong, fontSize = 12.sp, maxLines = 2, modifier = Modifier.weight(1f))
                            IconButton(onClick = { vm.chatStatusBanner = null }, modifier = Modifier.size(36.dp)) {
                                Icon(Icons.Rounded.Close, contentDescription = tr(lang, "关闭状态提示", "Dismiss status"), tint = palette.inkSecondary, modifier = Modifier.size(16.dp))
                            }
                        }
                    }
                }

                if (vm.pendingAttachments.isNotEmpty() || vm.isUploadingFiles) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .excludeFromShellHorizontalGesture()
                            .horizontalScroll(rememberScrollState())
                    ) {
                        if (vm.isUploadingFiles) {
                            LiquidGlassSurface(shape = CircleShape, elevation = 2.dp) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                                ) {
                                    CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(12.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text(tr(lang, "上传中...", "Uploading..."), fontSize = 11.sp, color = palette.inkSecondary)
                                }
                            }
                        }
                        vm.pendingAttachments.forEach { file ->
                            LiquidGlassSurface(shape = CircleShape, elevation = 2.dp) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                                ) {
                                    Icon(Icons.Rounded.AttachFile, contentDescription = null, modifier = Modifier.size(13.dp), tint = palette.inkSecondary)
                                    Spacer(Modifier.width(4.dp))
                                    Text(file.name, fontSize = 11.sp, color = palette.inkPrimary, maxLines = 1)
                                    Spacer(Modifier.width(4.dp))
                                    Icon(
                                        imageVector = Icons.Rounded.Close,
                                        contentDescription = "Remove",
                                        tint = palette.inkMuted,
                                        modifier = Modifier
                                            .size(14.dp)
                                            .clickable { vm.removePendingAttachment(file) }
                                    )
                                }
                            }
                        }
                    }
                }

                if (vm.isRecordingVoice) {
                    InlineVoiceWaveformBar(
                        samples = vm.voiceWaveformSamples,
                        elapsedSeconds = vm.voiceElapsedSeconds,
                        onCancel = { vm.cancelVoiceRecording() },
                        onStopToDraft = { vm.finishVoiceRecording(sendImmediately = false) },
                        onStopAndSend = { vm.finishVoiceRecording(sendImmediately = true) }
                    )
                } else {
                    val trimmed = vm.composerText.trim()
                    val hasPayload = trimmed.isNotEmpty() || vm.pendingAttachments.isNotEmpty()
                    val canSend = if (vm.activeDesktopSession != null) {
                        hasPayload && vm.activeDesktopCanSend
                    } else {
                        hasPayload
                    }
                    val plusRotation by animateFloatAsState(
                        targetValue = if (showPlusMenu) 45f else 0f,
                        animationSpec = tween(220),
                        label = "plusRot"
                    )

                    LiquidGlassSurface(
                        shape = RoundedCornerShape(24.dp),
                        elevation = 10.dp,
                        consumeTouches = true,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 10.dp)
                        ) {
                            Row(
                                verticalAlignment = Alignment.Bottom,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Box(modifier = Modifier.weight(1f).padding(vertical = 3.dp)) {
                                    if (vm.composerText.isEmpty()) {
                                        Text(
                                            text = tr(lang, "与 ${vm.identity.localizedName(lang)} 协作", "Collaborate with ${vm.identity.localizedName(lang)}"),
                                            color = palette.inkMuted,
                                            fontSize = 14.sp
                                        )
                                    }
                                    BasicTextField(
                                        value = vm.composerText,
                                        onValueChange = { vm.composerText = it },
                                        textStyle = TextStyle(color = palette.inkPrimary, fontSize = 14.sp, lineHeight = 20.sp),
                                        cursorBrush = SolidColor(palette.accentStrong),
                                        maxLines = 5,
                                        modifier = Modifier.fillMaxWidth()
                                    )
                                }
                                if (trimmed.isNotEmpty()) {
                                    Spacer(Modifier.width(6.dp))
                                    Surface(
                                        shape = CircleShape,
                                        color = palette.accent.copy(alpha = 0.14f),
                                        onClick = {
                                            if (!vm.isEnhancingPrompt) {
                                                vm.enhanceDraftPrompt()
                                            }
                                        },
                                        modifier = Modifier.size(34.dp)
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            if (vm.isEnhancingPrompt) {
                                                CircularProgressIndicator(strokeWidth = 2.dp, color = palette.accentStrong, modifier = Modifier.size(14.dp))
                                            } else {
                                                Icon(Icons.Rounded.AutoAwesome, contentDescription = "Enhance", tint = palette.accentStrong, modifier = Modifier.size(16.dp))
                                            }
                                        }
                                    }
                                }
                            }

                            Spacer(Modifier.height(8.dp))

                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Surface(
                                    shape = CircleShape,
                                    color = palette.chipSurface,
                                    onClick = { showPlusMenu = !showPlusMenu },
                                    modifier = Modifier.size(32.dp)
                                ) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Icon(
                                            imageVector = Icons.Rounded.Add,
                                            contentDescription = "More",
                                            tint = palette.inkPrimary,
                                            modifier = Modifier.size(18.dp).rotate(plusRotation)
                                        )
                                    }
                                }

                                Spacer(Modifier.weight(1f))

                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier
                                        .clip(CircleShape)
                                        .clickable {
                                            vm.prepareActiveModelPicker()
                                            showModelMenu = true
                                        }
                                        .padding(horizontal = 8.dp, vertical = 6.dp)
                                ) {
                                    Text(
                                        text = vm.activeModelDisplayName,
                                        color = palette.inkSecondary,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.widthIn(max = 136.dp)
                                    )
                                    Spacer(Modifier.width(3.dp))
                                    Icon(Icons.Rounded.KeyboardArrowDown, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(15.dp))
                                }

                                Surface(
                                    shape = CircleShape,
                                    color = palette.chipSurface.copy(alpha = 0.55f),
                                    onClick = {
                                        showPlusMenu = false
                                        triggerVoiceRecording(voiceChat = false)
                                    },
                                    modifier = Modifier.size(34.dp)
                                ) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Icon(Icons.Rounded.MicNone, contentDescription = "Speech to text", tint = palette.inkPrimary, modifier = Modifier.size(19.dp))
                                    }
                                }

                                if (vm.isStreaming) {
                                    Surface(
                                        shape = CircleShape,
                                        color = palette.danger,
                                        onClick = { vm.stopStreaming() },
                                        modifier = Modifier.size(34.dp)
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Icon(Icons.Rounded.Stop, contentDescription = "Stop", tint = Color.White, modifier = Modifier.size(16.dp))
                                        }
                                    }
                                    if (canSend) {
                                        Surface(
                                            shape = CircleShape,
                                            color = palette.accentStrong,
                                            onClick = {
                                                showPlusMenu = false
                                                vm.sendPrompt()
                                            },
                                            modifier = Modifier.width(38.dp).height(34.dp)
                                        ) {
                                            Box(contentAlignment = Alignment.Center) {
                                                Icon(Icons.Rounded.ArrowUpward, contentDescription = "Queue message", tint = Color.White, modifier = Modifier.size(17.dp))
                                            }
                                        }
                                    }
                                } else if (canSend) {
                                    Surface(
                                        shape = CircleShape,
                                        color = palette.accentStrong,
                                        onClick = {
                                            showPlusMenu = false
                                            vm.sendPrompt()
                                        },
                                        modifier = Modifier.width(40.dp).height(34.dp)
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Icon(Icons.Rounded.ArrowUpward, contentDescription = "Send", tint = Color.White, modifier = Modifier.size(17.dp))
                                        }
                                    }
                                } else {
                                    Surface(
                                        shape = CircleShape,
                                        color = palette.accentStrong,
                                        onClick = {
                                            showPlusMenu = false
                                            triggerVoiceRecording(voiceChat = true)
                                        },
                                        modifier = Modifier.width(42.dp).height(34.dp)
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Icon(Icons.Rounded.GraphicEq, contentDescription = "AI Voice Conversation", tint = Color.White, modifier = Modifier.size(17.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            androidx.compose.animation.AnimatedVisibility(
                visible = showPlusMenu,
                enter = fadeIn(tween(150)) + scaleIn(initialScale = 0.88f, transformOrigin = TransformOrigin(0f, 1f)),
                exit = fadeOut(tween(120)) + scaleOut(targetScale = 0.9f, transformOrigin = TransformOrigin(0f, 1f)),
                modifier = Modifier.padding(bottom = 104.dp)
            ) {
                LiquidGlassSurface(
                    shape = RoundedCornerShape(24.dp),
                    elevation = 14.dp,
                    consumeTouches = true,
                    modifier = Modifier.width(196.dp)
                ) {
                    Column(modifier = Modifier.padding(vertical = 8.dp, horizontal = 6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        PlusActionRow(
                            icon = Icons.Rounded.PhotoCamera,
                            title = tr(lang, "相机", "Camera")
                        ) {
                            showPlusMenu = false
                            launchCameraCapture()
                        }
                        PlusActionRow(
                            icon = Icons.Rounded.Image,
                            title = tr(lang, "照片", "Photos")
                        ) {
                            showPlusMenu = false
                            photoPickerLauncher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        }
                        PlusActionRow(
                            icon = Icons.Rounded.AttachFile,
                            title = tr(lang, "文件", "Files")
                        ) {
                            showPlusMenu = false
                            filePickerLauncher.launch(arrayOf("*/*"))
                        }
                        PlusActionRow(
                            icon = Icons.Rounded.AlternateEmail,
                            title = tr(lang, "技能", "Skills")
                        ) {
                            showPlusMenu = false
                            vm.loadSkills()
                            showSkillsDialog = true
                        }
                        if (vm.currentSessionId != null && vm.messages.isNotEmpty()) {
                            HorizontalDivider(color = palette.hairLine, modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp))
                            PlusActionRow(
                                icon = Icons.Rounded.Compress,
                                title = tr(lang, "压缩上下文", "Compact")
                            ) {
                                showPlusMenu = false
                                vm.compactCurrentSession()
                            }
                        }
                    }
                }
            }
        }
    }

    if (showModelMenu) {
        val desktopSession = vm.activeDesktopSession
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { showModelMenu = false },
            sheetState = sheetState,
            containerColor = palette.elevatedSurface,
            shape = RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp),
            dragHandle = {
                Box(
                    modifier = Modifier
                        .padding(top = 10.dp, bottom = 4.dp)
                        .width(36.dp)
                        .height(4.dp)
                        .clip(CircleShape)
                        .background(palette.inkMuted.copy(alpha = 0.35f))
                )
            }
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp)
                    .padding(bottom = 18.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 4.dp, vertical = 6.dp)
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (desktopSession != null) {
                                tr(lang, "${desktopSession.providerDisplayName()} 原生模型", "${desktopSession.providerDisplayName()} Models")
                            } else {
                                tr(lang, "选择模型", "Select Model")
                            },
                            color = palette.inkPrimary,
                            fontSize = 15.5.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = if (desktopSession != null) {
                                tr(lang, "下一条消息生效 · 仅用于当前 ${desktopSession.providerDisplayName()} 会话", "Applies from next message")
                            } else {
                                tr(lang, "用于 Dragon Claw 对话与任务执行", "Used for Dragon Claw chat and tools")
                            },
                            color = palette.inkMuted,
                            fontSize = 11.5.sp
                        )
                    }
                    if (desktopSession != null) {
                        IconButton(
                            onClick = { vm.loadDesktopModels(desktopSession.provider, forceLive = true) },
                            enabled = !vm.desktopModelsLoading
                        ) {
                            if (vm.desktopModelsLoading) {
                                CircularProgressIndicator(strokeWidth = 2.dp, color = palette.accentStrong, modifier = Modifier.size(16.dp))
                            } else {
                                Icon(Icons.Rounded.Refresh, contentDescription = "Refresh models", tint = palette.accentStrong, modifier = Modifier.size(20.dp))
                            }
                        }
                    }
                }

                Spacer(Modifier.height(6.dp))

                if (desktopSession != null && !vm.desktopModelsError.isNullOrBlank()) {
                    LiquidGlassSurface(
                        shape = RoundedCornerShape(12.dp),
                        tint = palette.danger,
                        tintAlpha = 0.1f,
                        elevation = 0.dp,
                        modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp)
                    ) {
                        Text(
                            text = vm.desktopModelsError!!,
                            color = palette.danger,
                            fontSize = 11.5.sp,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                        )
                    }
                }

                val isDesktopMode = desktopSession != null
                val desktopOptions = if (desktopSession != null) {
                    vm.desktopModelsByProvider[desktopSession.provider].orEmpty()
                } else {
                    emptyList()
                }
                val activeId = if (isDesktopMode) vm.activeDesktopSelectedModel else vm.selectedModelId

                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 360.dp)
                ) {
                    item(key = "__default__") {
                        val selected = activeId.isBlank()
                        ModelOptionSheetRow(
                            title = if (isDesktopMode) tr(lang, "默认（沿用客户端）", "Default (inherit client)") else tr(lang, "系统推荐模型", "Default Model"),
                            subtitle = if (isDesktopMode) tr(lang, "跟随电脑端当前所选模型", "Use active desktop client setting") else tr(lang, "平台自动调度最佳模型", "Auto-selected by platform"),
                            selected = selected,
                            onClick = {
                                vm.selectActiveModel("")
                                showModelMenu = false
                            }
                        )
                    }
                    if (isDesktopMode) {
                        if (vm.desktopModelsLoading && desktopOptions.isEmpty()) {
                            item(key = "__loading__") {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 14.dp)
                                ) {
                                    CircularProgressIndicator(strokeWidth = 2.dp, color = palette.accentStrong, modifier = Modifier.size(15.dp))
                                    Text(tr(lang, "正在读取原生模型列表...", "Loading native models..."), color = palette.inkSecondary, fontSize = 12.5.sp)
                                }
                            }
                        }
                        items(desktopOptions.size, key = { idx -> desktopOptions[idx].id }) { idx ->
                            val item = desktopOptions[idx]
                            val duplicateName = desktopOptions.count { it.name == item.name } > 1
                            ModelOptionSheetRow(
                                title = item.name,
                                subtitle = if (duplicateName || !item.id.equals(item.name, ignoreCase = true)) item.id else null,
                                selected = activeId == item.id,
                                onClick = {
                                    vm.selectActiveModel(item.id)
                                    showModelMenu = false
                                }
                            )
                        }
                    } else {
                        items(vm.models.size, key = { idx -> vm.models[idx].id }) { idx ->
                            val item = vm.models[idx]
                            val badge = item.provider.takeIf { !it.isNullOrBlank() }
                            ModelOptionSheetRow(
                                title = item.name,
                                subtitle = badge ?: item.id.takeIf { !it.equals(item.name, ignoreCase = true) },
                                selected = activeId == item.id,
                                onClick = {
                                    vm.selectActiveModel(item.id)
                                    showModelMenu = false
                                }
                            )
                        }
                    }
                }
            }
        }
    }

    if (showSkillsDialog) {
        val filteredSkills = remember(vm.skills, skillSearch, lang) {
            val q = skillSearch.trim().lowercase()
            if (q.isEmpty()) vm.skills
            else vm.skills.filter {
                it.localizedName(lang).lowercase().contains(q) ||
                    it.localizedDescription(lang).lowercase().contains(q) ||
                    it.id.lowercase().contains(q)
            }
        }
        AlertDialog(
            onDismissRequest = { showSkillsDialog = false },
            title = { Text(tr(lang, "技能与能力", "Skills")) },
            text = {
                Column(modifier = Modifier.fillMaxWidth().heightIn(max = 380.dp)) {
                    OutlinedTextField(
                        value = skillSearch,
                        onValueChange = { skillSearch = it },
                        placeholder = { Text(tr(lang, "搜索技能...", "Search skills..."), fontSize = 12.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(10.dp))
                    if (filteredSkills.isEmpty()) {
                        Text(tr(lang, "暂无匹配技能", "No matching skills"), color = palette.inkMuted, fontSize = 12.sp)
                    } else {
                        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            filteredSkills.forEach { skill ->
                                Surface(
                                    shape = RoundedCornerShape(12.dp),
                                    color = palette.chipSurface,
                                    onClick = {
                                        vm.applySkill(skill)
                                        showSkillsDialog = false
                                    },
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp)) {
                                        Text("@${skill.localizedName(lang)}", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                                        val desc = skill.localizedDescription(lang)
                                        if (desc.isNotBlank()) {
                                            Text(desc, fontSize = 11.sp, color = palette.inkSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showSkillsDialog = false }) { Text(tr(lang, "关闭", "Close")) }
            }
        )
    }

    lightboxPayload?.let { payload ->
        ImageLightboxDialog(
            payload = payload,
            language = lang,
            onDismiss = { lightboxPayload = null }
        )
    }
}

@Composable
private fun PlusActionRow(
    icon: ImageVector,
    title: String,
    onClick: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 7.dp)
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(34.dp)
                .background(palette.chipSurface, CircleShape)
        ) {
            Icon(icon, contentDescription = null, tint = palette.inkPrimary, modifier = Modifier.size(16.dp))
        }
        Spacer(Modifier.width(12.dp))
        Text(title, color = palette.inkPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun InlineVoiceWaveformBar(
    samples: List<Float>,
    elapsedSeconds: Int,
    onCancel: () -> Unit,
    onStopToDraft: () -> Unit,
    onStopAndSend: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    LiquidGlassSurface(
        shape = CircleShape,
        elevation = 10.dp,
        modifier = Modifier
            .fillMaxWidth()
            .border(0.8.dp, palette.accentStrong.copy(alpha = 0.35f), CircleShape)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 8.dp)
        ) {
            Surface(
                shape = CircleShape,
                color = palette.chipSurface,
                onClick = onCancel,
                modifier = Modifier.size(34.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.Close, contentDescription = "Cancel", tint = palette.inkPrimary, modifier = Modifier.size(16.dp))
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.5.dp),
                modifier = Modifier.weight(1f).height(26.dp)
            ) {
                val count = samples.size
                samples.forEachIndexed { idx, level ->
                    val h by animateDpAsState(
                        targetValue = (3f + level * 21f).dp,
                        animationSpec = tween(durationMillis = 70),
                        label = "bar_$idx"
                    )
                    val color = if (idx >= count - 8) palette.inkPrimary else palette.inkMuted.copy(alpha = 0.6f)
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(h)
                            .clip(CircleShape)
                            .background(color)
                    )
                }
            }

            val mins = elapsedSeconds / 60
            val secs = elapsedSeconds % 60
            Text(
                text = "%d:%02d".format(mins, secs),
                color = palette.inkMuted,
                fontSize = 11.sp,
                fontFamily = FontFamily.Monospace
            )

            Surface(
                shape = CircleShape,
                color = palette.chipSurface,
                onClick = onStopToDraft,
                modifier = Modifier.size(34.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.Check, contentDescription = "Transcribe to draft", tint = palette.inkPrimary, modifier = Modifier.size(16.dp))
                }
            }

            Surface(
                shape = CircleShape,
                color = palette.accentStrong,
                onClick = onStopAndSend,
                modifier = Modifier.size(34.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.ArrowUpward, contentDescription = "Send Voice", tint = Color.White, modifier = Modifier.size(17.dp))
                }
            }
        }
    }
}

@Composable
private fun ModelOptionSheetRow(
    title: String,
    subtitle: String? = null,
    selected: Boolean,
    onClick: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = if (selected) palette.accent.copy(alpha = 0.14f) else palette.chipSurface.copy(alpha = 0.45f),
        onClick = onClick,
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 13.dp, vertical = 11.dp)
        ) {
            Icon(
                imageVector = Icons.Rounded.Memory,
                contentDescription = null,
                tint = if (selected) palette.accentStrong else palette.inkMuted,
                modifier = Modifier.size(16.dp)
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    color = palette.inkPrimary,
                    fontSize = 13.5.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (!subtitle.isNullOrBlank()) {
                    Text(
                        text = subtitle,
                        color = palette.inkMuted,
                        fontSize = 10.5.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
            if (selected) {
                Icon(
                    imageVector = Icons.Rounded.Check,
                    contentDescription = "Selected",
                    tint = palette.accentStrong,
                    modifier = Modifier.size(17.dp)
                )
            }
        }
    }
}

@Composable
private fun AssistantThinkingBubbleItem(
    senderLabel: String,
    palette: com.example.newapp.ui.theme.DragonClawPalette,
    language: String
) {
    val infiniteTransition = rememberInfiniteTransition(label = "thinkingPulse")
    val pulse by infiniteTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1200, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulseFloat"
    )

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.Start,
        verticalAlignment = Alignment.Top
    ) {
        Image(
            painter = painterResource(id = R.drawable.dragon_claw_avatar),
            contentDescription = null,
            modifier = Modifier
                .size(32.dp)
                .clip(CircleShape)
                .border(
                    width = 1.5.dp,
                    color = palette.accent.copy(alpha = 0.35f + 0.35f * pulse),
                    shape = CircleShape
                )
        )

        Spacer(modifier = Modifier.width(10.dp))

        Column(horizontalAlignment = Alignment.Start) {
            Text(
                text = senderLabel,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = palette.inkSecondary,
                modifier = Modifier.padding(bottom = 4.dp, start = 2.dp)
            )

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .clip(RoundedCornerShape(18.dp))
                    .background(palette.cardSurface.copy(alpha = if (palette.isDark) 0.58f else 0.72f))
                    .border(
                        width = 1.dp,
                        brush = Brush.linearGradient(
                            listOf(
                                palette.accent.copy(alpha = 0.4f),
                                palette.accentStrong.copy(alpha = 0.15f),
                                Color.Transparent
                            )
                        ),
                        shape = RoundedCornerShape(18.dp)
                    )
                    .padding(horizontal = 14.dp, vertical = 10.dp)
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (i in 0..2) {
                        val dotPhase = (pulse + i * 0.33f) % 1f
                        val scale = 0.72f + 0.38f * kotlin.math.sin(dotPhase * Math.PI.toFloat())
                        val alpha = 0.40f + 0.60f * kotlin.math.sin(dotPhase * Math.PI.toFloat())
                        Box(
                            modifier = Modifier
                                .size(6.dp)
                                .graphicsLayer {
                                    scaleX = scale
                                    scaleY = scale
                                    this.alpha = alpha
                                }
                                .background(palette.accentStrong, CircleShape)
                        )
                    }
                }

                Text(
                    text = tr(language, "正在思考中...", "Thinking..."),
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.inkPrimary
                )
            }
        }
    }
}

@Composable
private fun ChatBubbleItem(
    message: ChatMessage,
    token: String,
    baseUrl: String,
    language: String,
    recordingId: String? = null,
    clipAudio: SettingsAudioPlayer? = null,
    senderLabel: String? = null,
    suppressActionFooter: Boolean = false,
    showTurnWorkingIndicator: Boolean = false,
    isUserExpanded: Boolean = false,
    onToggleUserExpanded: () -> Unit = {},
    isSpeaking: Boolean = false,
    isLoadingSpeech: Boolean = false,
    onToggleSpeak: (() -> Unit)? = null,
    onTapRecordingSpeaker: ((String, RecordingTranscriptLine) -> Unit)? = null,
    onRecordingClipError: ((String) -> Unit)? = null,
    onRetry: () -> Unit,
    onResolveApproval: (PendingApproval, String, String?) -> Unit,
    onOpenLightbox: (List<LightboxImageItem>, Int) -> Unit
) {
    val palette = LocalDragonClawPalette.current
    val clipboard = LocalClipboardManager.current
    var showThinking by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }

    val media = remember(message, baseUrl, language) { DragonClawHelpers.presentAssistantMedia(message, baseUrl, language) }
    val blocks = remember(media.text) { MarkdownParser.parse(media.text) }
    val inlineMarkdownImages = remember(blocks, baseUrl) {
        blocks.mapNotNull { block ->
            if (block.kind != MdBlockKind.IMAGE || block.imageUrl.isBlank()) return@mapNotNull null
            val resolved = DragonClawHelpers.resolveImageSourceUrl(baseUrl, block.imageUrl).ifBlank { block.imageUrl }
            val title = block.imageAlt.ifBlank { DragonClawHelpers.basename(block.imageUrl) }
            LightboxImageItem(urlString = resolved, title = title)
        }
    }
    val trailingAttachments = remember(media.attachments, inlineMarkdownImages, baseUrl) {
        if (media.attachments.isEmpty()) emptyList()
        else {
            val inlineUrls = inlineMarkdownImages.map { it.urlString.lowercase() }.toSet()
            media.attachments.filter { att ->
                if (!att.isImage) true
                else {
                    val resolved = att.url.ifBlank { DragonClawHelpers.resolveImageSourceUrl(baseUrl, att.path) }
                    resolved.isBlank() || resolved.lowercase() !in inlineUrls
                }
            }
        }
    }
    val allLightboxItems = remember(media.previews, media.attachments, inlineMarkdownImages, baseUrl) {
        val combined = mutableListOf<LightboxImageItem>()
        val seen = mutableSetOf<String>()
        (media.previews + media.attachments).filter { it.isImage }.forEach { att ->
            val url = att.url.ifBlank { DragonClawHelpers.resolveImageSourceUrl(baseUrl, att.path) }.ifBlank { att.path }
            if (url.isNotBlank() && seen.add(url.lowercase())) {
                combined.add(LightboxImageItem(urlString = url, title = att.displayName))
            }
        }
        inlineMarkdownImages.forEach { item ->
            if (seen.add(item.urlString.lowercase())) {
                combined.add(item)
            }
        }
        combined
    }

    if (message.isUser) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.End
        ) {
            Column(
                horizontalAlignment = Alignment.End,
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.widthIn(max = 310.dp)
            ) {
                if (message.attachments.isNotEmpty()) {
                    ChatAttachmentGallery(
                        attachments = message.attachments,
                        token = token,
                        baseUrl = baseUrl,
                        palette = palette,
                        language = language,
                        onOpenLightbox = onOpenLightbox
                    )
                }

                if (message.content.isNotEmpty()) {
                    CollapsibleUserTextBubble(
                        text = message.content,
                        messageKey = message.id,
                        language = language,
                        palette = palette,
                        isExpanded = isUserExpanded,
                        onToggleExpand = onToggleUserExpanded
                    )
                }
            }
        }
    } else {
        val trimmedStatus = message.statusText?.trim().orEmpty()
        val isThinkingStatus = trimmedStatus == "深度思考中..." || trimmedStatus == "Reasoning..."
        val isActivelyThinking = (message.isStreaming || showTurnWorkingIndicator) && (
            isThinkingStatus ||
                (message.thinking.isNotEmpty() && message.content.isEmpty() && message.toolCalls.all { it.isFinished })
            )

        Column(
            modifier = Modifier.fillMaxWidth().padding(end = 4.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Image(
                    painter = painterResource(id = R.drawable.dragon_claw_avatar),
                    contentDescription = null,
                    modifier = Modifier.size(24.dp).clip(CircleShape)
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = senderLabel?.takeIf { it.isNotBlank() } ?: "Dragon Claw",
                    color = palette.inkPrimary,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold
                )
                if (!message.statusText.isNullOrBlank()) {
                    Spacer(Modifier.width(8.dp))
                    LiquidGlassSurface(shape = CircleShape, tint = palette.accent, tintAlpha = 0.12f, elevation = 2.dp) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
                        ) {
                            if (isThinkingStatus) {
                                SilkyThinkingWaveBars(color = palette.accentStrong, barCount = 3, maxBarHeight = 10f)
                            } else {
                                CircularProgressIndicator(strokeWidth = 1.8.dp, color = palette.accentStrong, modifier = Modifier.size(11.dp))
                            }
                            Spacer(Modifier.width(5.dp))
                            Text(message.statusText!!, color = palette.accentStrong, fontSize = 11.sp)
                        }
                    }
                } else if (message.isStreaming || showTurnWorkingIndicator) {
                    Spacer(Modifier.width(8.dp))
                    CircularProgressIndicator(strokeWidth = 1.8.dp, color = palette.accentStrong, modifier = Modifier.size(12.dp))
                }
            }

            if (message.thinking.isNotEmpty()) {
                LiquidGlassSurface(
                    shape = RoundedCornerShape(14.dp),
                    elevation = 2.dp,
                    onClick = { showThinking = !showThinking },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (isActivelyThinking) {
                                val transition = rememberInfiniteTransition(label = "thinkingCard")
                                val phase by transition.animateFloat(
                                    initialValue = 0f,
                                    targetValue = 1f,
                                    animationSpec = infiniteRepeatable(
                                        animation = tween(durationMillis = 1600, easing = LinearEasing),
                                        repeatMode = RepeatMode.Restart
                                    ),
                                    label = "thinkingShimmer"
                                )
                                val breath = ((sin(phase * 2.0 * PI) + 1.0) * 0.5).toFloat()
                                val shimmerX = -80f + phase * 320f
                                val shimmerBrush = Brush.linearGradient(
                                    colors = listOf(
                                        palette.inkSecondary,
                                        palette.accentStrong,
                                        palette.inkSecondary
                                    ),
                                    start = Offset(shimmerX, 0f),
                                    end = Offset(shimmerX + 110f, 0f)
                                )
                                Icon(
                                    Icons.Rounded.Psychology,
                                    contentDescription = null,
                                    tint = palette.accentStrong.copy(alpha = 0.68f + 0.32f * breath),
                                    modifier = Modifier.size(14.dp).scale(0.95f + 0.07f * breath)
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    text = tr(language, "思考过程", "Thinking Process"),
                                    style = TextStyle(
                                        brush = shimmerBrush,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.SemiBold
                                    ),
                                    modifier = Modifier.weight(1f)
                                )
                                SilkyThinkingWaveBars(color = palette.accentStrong, barCount = 4, maxBarHeight = 11f)
                                Spacer(Modifier.width(6.dp))
                            } else {
                                Icon(Icons.Rounded.Psychology, contentDescription = null, tint = palette.accentStrong, modifier = Modifier.size(14.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    text = tr(language, "思考过程", "Thinking Process"),
                                    color = palette.inkSecondary,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.weight(1f)
                                )
                            }
                            Icon(
                                imageVector = if (showThinking) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                                contentDescription = null,
                                tint = palette.inkMuted,
                                modifier = Modifier.size(17.dp)
                            )
                        }
                        AnimatedVisibility(visible = showThinking) {
                            Text(
                                text = message.thinking,
                                color = palette.inkSecondary,
                                fontSize = 11.5.sp,
                                lineHeight = 16.5.sp,
                                modifier = Modifier.padding(top = 6.dp)
                            )
                        }
                    }
                }
            }

            if (message.toolCalls.isNotEmpty()) {
                ToolCallsFold(
                    traces = message.toolCalls,
                    live = message.isStreaming || showTurnWorkingIndicator,
                    palette = palette,
                    language = language
                )
            }

            if (message.approvals.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    message.approvals.forEach { approval ->
                        ApprovalCard(
                            approval = approval,
                            palette = palette,
                            language = language,
                            onResolve = { decision, scope ->
                                onResolveApproval(approval, decision, scope)
                            }
                        )
                    }
                }
            }

            if (media.previews.isNotEmpty()) {
                ChatAttachmentGallery(
                    attachments = media.previews,
                    token = token,
                    baseUrl = baseUrl,
                    palette = palette,
                    language = language,
                    onOpenLightbox = onOpenLightbox
                )
            }

            if (media.text.isNotEmpty()) {
                val parsedTranscript = remember(recordingId, message.isStreaming, media.text) {
                    if (!recordingId.isNullOrBlank() && !message.isStreaming) {
                        DragonClawHelpers.parseRecordingTranscript(media.text)
                    } else null
                }
                val headerBlocks = remember(parsedTranscript?.headerMarkdown) {
                    parsedTranscript?.headerMarkdown?.takeIf { it.isNotBlank() }?.let { MarkdownParser.parse(it) }
                }
                LiquidGlassSurface(
                    shape = RoundedCornerShape(18.dp),
                    elevation = 4.dp,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (parsedTranscript != null && !recordingId.isNullOrBlank()) {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)
                        ) {
                            if (headerBlocks != null) {
                                FormattedResponseContent(
                                    blocks = headerBlocks,
                                    rawText = parsedTranscript.headerMarkdown,
                                    token = token,
                                    baseUrl = baseUrl,
                                    onTapImage = { src, alt ->
                                        val items = allLightboxItems
                                        val idx = items.indexOfFirst { it.urlString.equals(src, ignoreCase = true) }
                                        if (idx >= 0) {
                                            onOpenLightbox(items, idx)
                                        } else {
                                            val title = alt.ifBlank { DragonClawHelpers.basename(src) }
                                            onOpenLightbox(listOf(LightboxImageItem(urlString = src, title = title)), 0)
                                        }
                                    }
                                )
                                HorizontalDivider(color = palette.hairLine)
                            }
                            RecordingTranscriptSection(
                                recordingId = recordingId,
                                lines = parsedTranscript.lines,
                                token = token,
                                baseUrl = baseUrl,
                                clipAudio = clipAudio,
                                palette = palette,
                                language = language,
                                onTapSpeaker = { line -> onTapRecordingSpeaker?.invoke(recordingId, line) },
                                onClipError = { err -> onRecordingClipError?.invoke(err) }
                            )
                        }
                    } else {
                        FormattedResponseContent(
                            blocks = blocks,
                            rawText = media.text,
                            token = token,
                            baseUrl = baseUrl,
                            onTapImage = { src, alt ->
                                val items = allLightboxItems
                                val idx = items.indexOfFirst { it.urlString.equals(src, ignoreCase = true) }
                                if (idx >= 0) {
                                    onOpenLightbox(items, idx)
                                } else {
                                    val title = alt.ifBlank { DragonClawHelpers.basename(src) }
                                    onOpenLightbox(listOf(LightboxImageItem(urlString = src, title = title)), 0)
                                }
                            },
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)
                        )
                    }
                }
            }

            if (trailingAttachments.isNotEmpty()) {
                ChatAttachmentGallery(
                    attachments = trailingAttachments,
                    token = token,
                    baseUrl = baseUrl,
                    palette = palette,
                    language = language,
                    onOpenLightbox = onOpenLightbox
                )
            }

            if (!message.isStreaming && !suppressActionFooter) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    LiquidGlassSurface(
                        shape = CircleShape,
                        elevation = 2.dp,
                        onClick = {
                            clipboard.setText(AnnotatedString(message.content))
                            copied = true
                        }
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                        ) {
                            Icon(if (copied) Icons.Rounded.Check else Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(12.dp), tint = palette.inkSecondary)
                            Spacer(Modifier.width(4.dp))
                            Text(if (copied) tr(language, "已复制", "Copied") else tr(language, "复制", "Copy"), fontSize = 11.sp, color = palette.inkSecondary)
                        }
                    }
                    if (onToggleSpeak != null) {
                        LiquidGlassSurface(
                            shape = CircleShape,
                            elevation = 2.dp,
                            onClick = onToggleSpeak
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                            ) {
                                if (isLoadingSpeech) {
                                    CircularProgressIndicator(
                                        modifier = Modifier.size(12.dp),
                                        strokeWidth = 1.6.dp,
                                        color = palette.accentStrong
                                    )
                                } else {
                                    Icon(
                                        imageVector = if (isSpeaking) Icons.Rounded.StopCircle else Icons.Rounded.VolumeUp,
                                        contentDescription = null,
                                        modifier = Modifier.size(12.dp),
                                        tint = if (isSpeaking) palette.accentStrong else palette.inkSecondary
                                    )
                                }
                                Spacer(Modifier.width(4.dp))
                                Text(
                                    text = when {
                                        isLoadingSpeech -> tr(language, "合成中", "Loading")
                                        isSpeaking -> tr(language, "停止", "Stop")
                                        else -> tr(language, "朗读", "Read")
                                    },
                                    fontSize = 11.sp,
                                    color = if (isSpeaking || isLoadingSpeech) palette.accentStrong else palette.inkSecondary
                                )
                            }
                        }
                    }
                    LiquidGlassSurface(
                        shape = CircleShape,
                        elevation = 2.dp,
                        onClick = onRetry
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                        ) {
                            Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(12.dp), tint = palette.inkSecondary)
                            Spacer(Modifier.width(4.dp))
                            Text(tr(language, "重试", "Retry"), fontSize = 11.sp, color = palette.inkSecondary)
                        }
                    }
                    Spacer(Modifier.weight(1f))
                    message.modelName?.takeIf { it.isNotBlank() }?.let {
                        Text(it, color = palette.inkMuted, fontSize = 11.sp)
                    }
                    message.outputTokens?.let {
                        Text("${it} tok", color = palette.inkMuted, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
                    }
                }
            }
        }
    }
}

@Composable
private fun SharedMessageCommentRow(
    comments: List<SharedMessageComment>,
    rightAligned: Boolean,
    expandedId: String?,
    language: String,
    onToggle: (String) -> Unit,
    onAdd: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = if (rightAligned) Alignment.End else Alignment.Start
    ) {
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState(), reverseScrolling = rightAligned),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            comments.forEach { comment ->
                Surface(
                    onClick = { onToggle(comment.id) },
                    shape = CircleShape,
                    color = palette.chipSurface
                ) {
                    Row(
                        modifier = Modifier.widthIn(max = 154.dp).padding(horizontal = 8.dp, vertical = 5.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(comment.displayName, modifier = Modifier.widthIn(max = 54.dp), fontSize = 11.sp,
                            maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                        Text(comment.body, modifier = Modifier.weight(1f, fill = false), fontSize = 11.sp,
                            maxLines = 1, overflow = TextOverflow.Ellipsis, color = palette.inkSecondary)
                        Icon(
                            if (comment.id == expandedId) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                            contentDescription = null, modifier = Modifier.size(13.dp), tint = palette.inkMuted
                        )
                    }
                }
            }
            IconButton(onClick = onAdd, modifier = Modifier.size(38.dp)) {
                Icon(Icons.Rounded.ChatBubbleOutline, contentDescription = tr(language, "添加评论", "Add comment"),
                    modifier = Modifier.size(16.dp), tint = palette.inkSecondary)
            }
        }
        val comment = comments.firstOrNull { it.id == expandedId }
        AnimatedVisibility(visible = comment != null) {
            if (comment != null) {
                Column(
                    Modifier.widthIn(max = 360.dp).padding(top = 4.dp)
                        .background(palette.elevatedSurface, RoundedCornerShape(12.dp)).padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(comment.displayName, color = palette.inkPrimary, fontWeight = FontWeight.SemiBold, fontSize = 12.sp)
                    if (comment.quote.isNotBlank()) Text(comment.quote, color = palette.inkMuted, fontSize = 12.sp)
                    Text(comment.body, color = palette.inkSecondary, fontSize = 13.sp)
                }
            }
        }
    }
}

@Composable
private fun SharedCommentDialog(language: String, onDismiss: () -> Unit, onSend: suspend (String) -> Unit) {
    var body by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    AlertDialog(
        onDismissRequest = { if (!sending) onDismiss() },
        title = { Text(tr(language, "添加评论", "Add comment")) },
        text = {
            OutlinedTextField(
                value = body,
                onValueChange = { if (it.length <= 2000) body = it },
                label = { Text(tr(language, "写下评论", "Write a comment")) },
                supportingText = if (failed) ({ Text(tr(language, "评论发送失败，请重试", "Could not send the comment. Try again.")) }) else null,
                isError = failed,
                minLines = 3
            )
        },
        confirmButton = {
            TextButton(
                enabled = body.isNotBlank() && !sending,
                onClick = {
                    sending = true
                    failed = false
                    scope.launch {
                        runCatching { onSend(body.trim()) }.onSuccess { onDismiss() }.onFailure { failed = true }
                        sending = false
                    }
                }
            ) { Text(tr(language, "发送", "Send")) }
        },
        dismissButton = { TextButton(enabled = !sending, onClick = onDismiss) { Text(tr(language, "取消", "Cancel")) } }
    )
}

@Composable
private fun CollapsibleUserTextBubble(
    text: String,
    messageKey: String,
    language: String,
    palette: DragonClawPalette,
    isExpanded: Boolean,
    onToggleExpand: () -> Unit
) {
    val foldLines = DragonClawHelpers.USER_MESSAGE_FOLD_MAX_LINES
    var exceedsFoldLimit by remember(messageKey, text) { mutableStateOf(false) }

    Column(
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        LiquidGlassSurface(
            shape = RoundedCornerShape(18.dp),
            tint = palette.accent,
            tintAlpha = 0.16f,
            elevation = 4.dp,
            modifier = Modifier.animateContentSize(
                animationSpec = spring(stiffness = Spring.StiffnessMediumLow)
            )
        ) {
            val shouldCollapseVisual = exceedsFoldLimit && !isExpanded
            val textModifier = if (shouldCollapseVisual) {
                Modifier
                    .padding(horizontal = 12.dp, vertical = 8.dp)
                    .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                    .drawWithContent {
                        drawContent()
                        drawRect(
                            brush = Brush.verticalGradient(
                                0.68f to Color.Black,
                                1.0f to Color.Transparent
                            ),
                            blendMode = BlendMode.DstIn
                        )
                    }
            } else {
                Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
            }

            SelectionContainer {
                Text(
                    text = text,
                    color = palette.inkPrimary,
                    fontSize = 12.5.sp,
                    lineHeight = 17.5.sp,
                    maxLines = if (isExpanded) Int.MAX_VALUE else foldLines,
                    overflow = TextOverflow.Ellipsis,
                    onTextLayout = { layoutResult ->
                        if (layoutResult.lineCount > foldLines || layoutResult.hasVisualOverflow) {
                            exceedsFoldLimit = true
                        }
                    },
                    modifier = textModifier
                )
            }
        }

        if (exceedsFoldLimit) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp),
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(onClick = onToggleExpand)
                    .padding(horizontal = 8.dp, vertical = 3.dp)
            ) {
                Text(
                    text = tr(
                        language,
                        if (isExpanded) "收起全文" else "展开全文",
                        if (isExpanded) "Show less" else "Show more"
                    ),
                    color = palette.inkSecondary,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Medium
                )
                Icon(
                    imageVector = if (isExpanded) Icons.Rounded.KeyboardArrowUp else Icons.Rounded.KeyboardArrowDown,
                    contentDescription = null,
                    tint = palette.inkSecondary,
                    modifier = Modifier.size(14.dp)
                )
            }
        }
    }
}

/** 连续的工具调用默认折叠：进行中折叠头滚动显示当前步骤，点按展开全部步骤。 */
@Composable
private fun ToolCallsFold(
    traces: List<ToolCallTrace>,
    live: Boolean,
    palette: DragonClawPalette,
    language: String
) {
    if (traces.size < 2) {
        traces.forEach { ToolCallRow(it, palette) }
        return
    }
    var expanded by rememberSaveable(traces.first().callId) { mutableStateOf(false) }
    val summary = DragonClawHelpers.toolFoldSummary(traces, language)
    val active = summary.running || live
    val caret by animateFloatAsState(if (expanded) 180f else 0f, spring(stiffness = Spring.StiffnessMediumLow), label = "toolFoldCaret")
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(if (active) palette.accentStrong.copy(alpha = 0.08f) else palette.elevatedSurface)
                .border(1.dp, if (active) palette.accentStrong.copy(alpha = 0.28f) else palette.inkMuted.copy(alpha = 0.14f), RoundedCornerShape(12.dp))
                .clickable { expanded = !expanded }
                .padding(horizontal = 10.dp, vertical = 8.dp)
        ) {
            when {
                active -> CircularProgressIndicator(strokeWidth = 1.8.dp, color = palette.accentStrong, modifier = Modifier.size(13.dp))
                summary.failed > 0 -> Icon(Icons.Rounded.Error, contentDescription = null, tint = palette.danger, modifier = Modifier.size(15.dp))
                else -> Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = palette.accentStrong, modifier = Modifier.size(15.dp))
            }
            Spacer(Modifier.width(8.dp))
            Box(modifier = Modifier.weight(1f).clipToBounds()) {
                if (active) {
                    val shimmer = rememberInfiniteTransition(label = "toolFoldShimmer")
                    val pulse by shimmer.animateFloat(0.55f, 1f, infiniteRepeatable(tween(900, easing = LinearEasing), RepeatMode.Reverse), label = "toolFoldPulse")
                    AnimatedContent(
                        targetState = Triple(summary.currentIndex, summary.currentName, summary.currentDetail),
                        transitionSpec = {
                            (slideInVertically(tween(280)) { it } + fadeIn(tween(280))) togetherWith
                                (slideOutVertically(tween(280)) { -it } + fadeOut(tween(200)))
                        },
                        label = "toolFoldStep"
                    ) { (_, name, detail) ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(name, color = palette.inkPrimary.copy(alpha = pulse), fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                            if (detail.isNotBlank()) {
                                Spacer(Modifier.width(6.dp))
                                Text(detail, color = palette.inkMuted, fontSize = 10.5.sp, fontFamily = FontFamily.Monospace, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                } else {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(summary.title, color = palette.inkPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        Spacer(Modifier.width(6.dp))
                        Text(summary.kinds, color = palette.inkMuted, fontSize = 10.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            Spacer(Modifier.width(6.dp))
            val meta = if (active) summary.stepLabel else summary.failedLabel
            if (meta.isNotEmpty()) {
                Text(meta, color = if (active) palette.inkMuted else palette.danger, fontSize = 10.sp)
                Spacer(Modifier.width(4.dp))
            }
            Icon(Icons.Rounded.ExpandMore, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(16.dp).rotate(caret))
        }
        AnimatedVisibility(
            visible = expanded,
            enter = expandVertically(spring(stiffness = Spring.StiffnessMediumLow)) + fadeIn(tween(220)),
            exit = shrinkVertically(spring(stiffness = Spring.StiffnessMediumLow)) + fadeOut(tween(160))
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(5.dp),
                modifier = Modifier.padding(start = 8.dp)
            ) {
                traces.forEach { ToolCallRow(it, palette) }
            }
        }
    }
}

@Composable
private fun ToolCallRow(trace: ToolCallTrace, palette: DragonClawPalette) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .background(palette.elevatedSurface, RoundedCornerShape(12.dp))
            .padding(horizontal = 10.dp, vertical = 7.dp)
    ) {
        if (trace.isFinished) {
            Icon(
                imageVector = if (trace.ok) Icons.Rounded.CheckCircle else Icons.Rounded.Error,
                contentDescription = null,
                tint = if (trace.ok) palette.accentStrong else palette.danger,
                modifier = Modifier.size(15.dp)
            )
        } else {
            CircularProgressIndicator(strokeWidth = 1.8.dp, modifier = Modifier.size(13.dp))
        }
        Spacer(Modifier.width(8.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(trace.toolName, color = palette.inkPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
            val detail = trace.summary.ifBlank { trace.argsSummary }
            if (detail.isNotBlank()) {
                Text(detail, color = palette.inkMuted, fontSize = 10.5.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        trace.durationMs?.let { ms ->
            Text("${ms}ms", color = palette.inkMuted, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
        }
    }
}

@Composable
private fun ApprovalCard(
    approval: PendingApproval,
    palette: DragonClawPalette,
    language: String,
    onResolve: (String, String?) -> Unit
) {
    val isNegativeOutcome = approval.chosenDecision == "deny" ||
        approval.chosenDecision == "timeout" ||
        approval.chosenDecision == "aborted" ||
        approval.chosenDecision == "abort"
    val headerAccent = when {
        !approval.isPending -> if (isNegativeOutcome) palette.danger else palette.accentStrong
        approval.isDanger -> palette.danger
        else -> palette.warning
    }
    val localizedName = DragonClawHelpers.toolDisplayName(approval.toolName, language)
    val toolTitle = if (approval.title.isNotBlank() && approval.title != localizedName) {
        "$localizedName · ${approval.title}"
    } else {
        localizedName
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(
                if (approval.isDanger && approval.isPending) {
                    palette.danger.copy(alpha = 0.10f)
                } else {
                    palette.elevatedSurface.copy(alpha = 0.94f)
                }
            )
            .border(
                width = if (approval.isPending) 1.dp else 0.7.dp,
                color = headerAccent.copy(alpha = if (approval.isPending) 0.45f else 0.22f),
                shape = RoundedCornerShape(16.dp)
            )
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Icon(
                imageVector = when {
                    approval.isDanger -> Icons.Rounded.Warning
                    approval.isPending -> Icons.Rounded.Security
                    else -> Icons.Rounded.VerifiedUser
                },
                contentDescription = null,
                tint = headerAccent,
                modifier = Modifier.size(18.dp)
            )
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = toolTitle,
                    color = palette.inkPrimary,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Bold
                )
                if (approval.isPending) {
                    Text(
                        text = if (approval.isDanger) {
                            tr(language, "涉及敏感或高危边界，需要明确确认", "Sensitive or high-risk operation requires confirmation")
                        } else {
                            tr(language, "等待你的授权后继续执行", "Waiting for your approval to proceed")
                        },
                        color = if (approval.isDanger) palette.danger else palette.inkMuted,
                        fontSize = 10.5.sp
                    )
                }
            }
            Box(
                modifier = Modifier
                    .background(headerAccent.copy(alpha = 0.14f), CircleShape)
                    .padding(horizontal = 8.dp, vertical = 3.dp)
            ) {
                Text(
                    text = if (approval.isPending) {
                        if (approval.isDanger) tr(language, "高危", "Danger") else tr(language, "待确认", "Pending")
                    } else {
                        DragonClawHelpers.approvalStatusLabel(approval.chosenDecision, approval.chosenScope, language)
                    },
                    color = headerAccent,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }

        if (approval.impact.isNotBlank()) {
            Text(
                text = approval.impact,
                color = palette.inkSecondary,
                fontSize = 11.5.sp
            )
        }

        if (approval.command.isNotBlank()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.cardSurface.copy(alpha = 0.9f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Text(
                    text = approval.command,
                    color = palette.inkPrimary,
                    fontSize = 11.5.sp,
                    fontFamily = FontFamily.Monospace
                )
                if (approval.cwd.isNotBlank()) {
                    Text(
                        text = "${tr(language, "目录", "cwd")}: ${approval.cwd}",
                        color = palette.inkMuted,
                        fontSize = 10.sp,
                        fontFamily = FontFamily.Monospace,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }

        if (approval.filePath.isNotBlank()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.cardSurface.copy(alpha = 0.85f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 7.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Description,
                        contentDescription = null,
                        tint = palette.inkMuted,
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        text = approval.filePath,
                        color = palette.inkPrimary,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    if (approval.added > 0 || approval.removed > 0) {
                        Text(
                            text = "+${approval.added} -${approval.removed}",
                            color = palette.inkSecondary,
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            fontFamily = FontFamily.Monospace
                        )
                    }
                }
                if (approval.renameTo.isNotBlank()) {
                    Text(
                        text = "-> ${approval.renameTo}",
                        color = palette.accentStrong,
                        fontSize = 10.5.sp,
                        fontFamily = FontFamily.Monospace
                    )
                }
                if (approval.recursive) {
                    Text(
                        text = tr(language, "包含子目录（递归）", "Recursive directory operation"),
                        color = palette.danger,
                        fontSize = 10.sp
                    )
                }
            }
        }

        if (approval.channel.isNotBlank() || approval.targets.isNotBlank() || approval.message.isNotBlank()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.cardSurface.copy(alpha = 0.85f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 7.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                val route = listOf(approval.channel, approval.targets).filter { it.isNotBlank() }.joinToString(" -> ")
                if (route.isNotBlank()) {
                    Text(route, color = palette.inkPrimary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                }
                if (approval.message.isNotBlank()) {
                    Text(
                        text = approval.message,
                        color = palette.inkSecondary,
                        fontSize = 11.sp,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }

        if (approval.fields.isNotEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.cardSurface.copy(alpha = 0.8f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 7.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                approval.fields.forEach { field ->
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (field.label.isNotBlank()) {
                            Text(
                                text = "${field.label}:",
                                color = palette.inkMuted,
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        Text(
                            text = field.value,
                            color = palette.inkPrimary,
                            fontSize = 10.5.sp,
                            fontFamily = FontFamily.Monospace,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
        }

        if (approval.diff.isNotBlank() && approval.isPending) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 130.dp)
                    .background(palette.cardSurface.copy(alpha = 0.92f), RoundedCornerShape(10.dp))
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 10.dp, vertical = 8.dp)
            ) {
                Text(
                    text = approval.diff,
                    color = palette.inkSecondary,
                    fontSize = 10.5.sp,
                    fontFamily = FontFamily.Monospace
                )
            }
        }

        if (approval.dangers.isNotEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.danger.copy(alpha = 0.09f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 7.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                approval.dangers.forEach { item ->
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Top) {
                        Icon(
                            imageVector = Icons.Rounded.Warning,
                            contentDescription = null,
                            tint = palette.danger,
                            modifier = Modifier.size(13.dp).padding(top = 1.dp)
                        )
                        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                            val title = item.label.ifBlank { item.category }
                            if (title.isNotBlank()) {
                                Text(title, color = palette.danger, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                            }
                            if (item.reason.isNotBlank()) {
                                Text(item.reason, color = palette.inkSecondary, fontSize = 10.5.sp)
                            }
                        }
                    }
                }
            }
        }

        if (approval.risks.isNotEmpty() && approval.isPending) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                approval.risks.forEach { risk ->
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Top) {
                        Icon(
                            imageVector = Icons.Rounded.Info,
                            contentDescription = null,
                            tint = palette.warning,
                            modifier = Modifier.size(13.dp).padding(top = 1.dp)
                        )
                        Text(risk, color = palette.inkSecondary, fontSize = 10.5.sp)
                    }
                }
            }
        }

        approval.errorMessage?.takeIf { it.isNotBlank() }?.let { err ->
            Text(
                text = err,
                color = palette.danger,
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium
            )
        }

        if (approval.isPending) {
            if (approval.isSubmitting) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.padding(vertical = 4.dp)
                ) {
                    CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(14.dp), color = palette.accentStrong)
                    Text(
                        text = tr(language, "正在提交确认结果...", "Submitting decision..."),
                        color = palette.inkMuted,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (approval.canOfferFullAccess) {
                        Button(
                            onClick = { onResolve("full", null) },
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = palette.accentStrong,
                                contentColor = Color.White
                            ),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 9.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.VerifiedUser,
                                        contentDescription = null,
                                        modifier = Modifier.size(15.dp)
                                    )
                                    Text(
                                        text = tr(language, "本对话完全访问（后续不再询问）", "Full access for this chat"),
                                        fontSize = 12.5.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                }
                                Text(
                                    text = tr(language, "高危操作（删改敏感/系统文件等）仍会单独确认", "High-risk operations still ask for confirmation"),
                                    fontSize = 9.5.sp,
                                    color = Color.White.copy(alpha = 0.88f)
                                )
                            }
                        }
                    } else if (approval.canOfferAlwaysAllow) {
                        OutlinedButton(
                            onClick = { onResolve("always", "session") },
                            shape = RoundedCornerShape(11.dp),
                            border = BorderStroke(1.dp, palette.accentStrong.copy(alpha = 0.55f)),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = tr(language, "本对话总是允许同类操作", "Always allow in this chat"),
                                color = palette.accentStrong,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }

                    if (approval.isDanger && !approval.noAlways && approval.approvalUrl.isNullOrBlank() && approval.dangerScopes.isNotEmpty()) {
                        val preferredScope = if ("session" in approval.dangerScopes) "session" else approval.dangerScopes.first()
                        OutlinedButton(
                            onClick = { onResolve("always", preferredScope) },
                            shape = RoundedCornerShape(11.dp),
                            border = BorderStroke(1.dp, palette.warning.copy(alpha = 0.65f)),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = if (preferredScope == "session") {
                                    tr(language, "本对话同类高危操作不再提示", "Allow this risk category in this chat")
                                } else {
                                    tr(language, "本次及后续放行此类操作", "Allow this risk category")
                                },
                                color = palette.warning,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }

                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        val allowTint = if (approval.isDanger) palette.danger else palette.accentStrong
                        OutlinedButton(
                            onClick = { onResolve("allow", null) },
                            shape = RoundedCornerShape(11.dp),
                            border = BorderStroke(1.dp, allowTint.copy(alpha = 0.55f)),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text(
                                text = tr(language, "允许本次", "Allow once"),
                                color = allowTint,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        OutlinedButton(
                            onClick = { onResolve("deny", null) },
                            shape = RoundedCornerShape(11.dp),
                            border = BorderStroke(1.dp, palette.inkMuted.copy(alpha = 0.45f)),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text(
                                text = tr(language, "拒绝", "Deny"),
                                color = palette.inkSecondary,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FormattedResponseContent(
    blocks: List<MdBlock>,
    rawText: String,
    token: String,
    baseUrl: String,
    onTapImage: (String, String) -> Unit,
    modifier: Modifier = Modifier
) {
    val palette = LocalDragonClawPalette.current
    val clipboard = LocalClipboardManager.current

    // One container per message, so a long-press selection can be dragged across paragraphs and lists.
    val selectionClipboard = remember(clipboard, blocks, palette) {
        object : ClipboardManager by clipboard {
            override fun setText(annotatedString: AnnotatedString) {
                val segments = selectableSegments(blocks, palette)
                clipboard.setText(AnnotatedString(SelectedTextFormatter.format(annotatedString.text, segments)))
            }
        }
    }
    CompositionLocalProvider(LocalClipboardManager provides selectionClipboard) {
        SelectionContainer(modifier = modifier) {
            Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                if (blocks.isEmpty() && rawText.isNotEmpty()) {
                    Text(
                        text = rawText,
                        color = palette.inkPrimary,
                        fontSize = 14.5.sp,
                        lineHeight = 22.sp
                    )
                } else {
                    val runs = remember(blocks) { DragonClawHelpers.buildMarkdownRenderRuns(blocks) }
                    runs.forEachIndexed { index, run ->
                        val group = run.imageGroup
                        val singleBlock = run.block
                        if (group.size >= 2) {
                            val deckItems = remember(group, baseUrl) {
                                group.mapNotNull { imgBlock ->
                                    val resolved = DragonClawHelpers.resolveImageSourceUrl(baseUrl, imgBlock.imageUrl)
                                        .ifBlank { imgBlock.imageUrl }
                                    if (resolved.isBlank()) null else {
                                        val title = imgBlock.imageAlt.ifBlank { DragonClawHelpers.basename(imgBlock.imageUrl) }
                                        LightboxImageItem(urlString = resolved, title = title)
                                    }
                                }
                            }
                            if (deckItems.isNotEmpty()) {
                                DisableSelection {
                                    ChatStackedImageDeck(
                                        items = deckItems,
                                        token = token,
                                        palette = palette,
                                        onOpenLightbox = { items, tappedIdx ->
                                            val item = items.getOrNull(tappedIdx) ?: return@ChatStackedImageDeck
                                            onTapImage(item.urlString, item.title)
                                        }
                                    )
                                }
                            }
                        } else if (singleBlock != null) {
                            MdBlockItemView(
                                block = singleBlock,
                                isFirst = index == 0,
                                palette = palette,
                                token = token,
                                baseUrl = baseUrl,
                                onCopyCode = { code -> clipboard.setText(AnnotatedString(code)) },
                                onTapImage = onTapImage
                            )
                        }
                    }
                }
            }
        }
    }
}

/** Every selectable text of [blocks] in the order [MdBlockItemView] draws them. */
private fun selectableSegments(blocks: List<MdBlock>, palette: DragonClawPalette): List<SelectableTextSegment> {
    fun plain(spans: List<MdSpan>) = buildMdAnnotatedString(spans, 14.5f, false, palette).text
    return blocks.flatMap { block ->
        when (block.kind) {
            MdBlockKind.BULLET_ITEM -> listOf(
                SelectableTextSegment(bulletGlyph(block.level), " "),
                SelectableTextSegment(plain(block.spans))
            )
            MdBlockKind.ORDERED_ITEM -> listOf(
                SelectableTextSegment(block.marker, " "),
                SelectableTextSegment(plain(block.spans))
            )
            MdBlockKind.CODE_BLOCK -> listOf(SelectableTextSegment(block.codeText))
            MdBlockKind.TABLE -> block.tableRows.flatMap { row ->
                row.mapIndexed { i, cell -> SelectableTextSegment(plain(cell), if (i < row.lastIndex) "\t" else "\n") }
            }
            MdBlockKind.HEADING, MdBlockKind.PARAGRAPH, MdBlockKind.BLOCKQUOTE ->
                listOf(SelectableTextSegment(plain(block.spans)))
            else -> emptyList()
        }
    }
}

private fun bulletGlyph(level: Int): String = when (level) {
    0 -> "•"
    1 -> "◦"
    else -> "▪"
}

@Composable
private fun MdBlockItemView(
    block: MdBlock,
    isFirst: Boolean,
    palette: DragonClawPalette,
    token: String,
    baseUrl: String,
    onCopyCode: (String) -> Unit,
    onTapImage: (String, String) -> Unit
) {
    when (block.kind) {
        MdBlockKind.HEADING -> {
            val fontSize = when (block.level) {
                1 -> 18.sp
                2 -> 16.5.sp
                3 -> 15.5.sp
                else -> 14.5.sp
            }
            val lineHeight = when (block.level) {
                1 -> 25.sp
                2 -> 23.sp
                else -> 22.sp
            }
            MdSpanText(
                spans = block.spans,
                baseSizeSp = fontSize.value,
                lineHeightSp = lineHeight.value,
                forceBold = true,
                palette = palette,
                token = token,
                baseUrl = baseUrl,
                modifier = Modifier.padding(top = if (isFirst) 0.dp else 5.dp)
            )
        }

        MdBlockKind.PARAGRAPH -> {
            MdSpanText(
                spans = block.spans,
                baseSizeSp = 14.5f,
                lineHeightSp = 22f,
                forceBold = false,
                palette = palette,
                token = token,
                baseUrl = baseUrl
            )
        }

        MdBlockKind.BULLET_ITEM -> {
            val indentDp = (block.level * 15).dp
            Row(
                verticalAlignment = Alignment.Top,
                modifier = Modifier.fillMaxWidth().padding(start = indentDp)
            ) {
                Text(
                    text = bulletGlyph(block.level),
                    color = if (block.level == 0) palette.inkPrimary else palette.inkSecondary,
                    fontSize = 14.5.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.width(16.dp)
                )
                MdSpanText(
                    spans = block.spans,
                    baseSizeSp = 14.5f,
                    lineHeightSp = 22f,
                    forceBold = false,
                    palette = palette,
                    token = token,
                    baseUrl = baseUrl,
                    modifier = Modifier.weight(1f)
                )
            }
        }

        MdBlockKind.ORDERED_ITEM -> {
            val indentDp = (block.level * 15).dp
            Row(
                verticalAlignment = Alignment.Top,
                modifier = Modifier.fillMaxWidth().padding(start = indentDp)
            ) {
                Text(
                    text = block.marker,
                    color = palette.inkPrimary,
                    fontSize = 14.5.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.widthIn(min = 24.dp).padding(end = 6.dp)
                )
                MdSpanText(
                    spans = block.spans,
                    baseSizeSp = 14.5f,
                    lineHeightSp = 22f,
                    forceBold = false,
                    palette = palette,
                    token = token,
                    baseUrl = baseUrl,
                    modifier = Modifier.weight(1f)
                )
            }
        }

        MdBlockKind.BLOCKQUOTE -> {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.elevatedSurface.copy(alpha = 0.7f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp)
            ) {
                Box(
                    modifier = Modifier
                        .width(3.dp)
                        .heightIn(min = 20.dp)
                        .background(palette.accentStrong.copy(alpha = 0.85f), RoundedCornerShape(2.dp))
                )
                Spacer(Modifier.width(10.dp))
                MdSpanText(
                    spans = block.spans,
                    baseSizeSp = 14f,
                    lineHeightSp = 21f,
                    forceBold = false,
                    palette = palette,
                    token = token,
                    baseUrl = baseUrl,
                    modifier = Modifier.weight(1f)
                )
            }
        }

        MdBlockKind.DIVIDER -> {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 4.dp)
                    .height(1.dp)
                    .background(palette.hairLine)
            )
        }

        MdBlockKind.CODE_BLOCK -> {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.elevatedSurface, RoundedCornerShape(12.dp))
                    .border(0.75.dp, palette.hairLine, RoundedCornerShape(12.dp))
                    .clip(RoundedCornerShape(12.dp))
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(palette.hairLine)
                        .padding(horizontal = 11.dp, vertical = 6.dp)
                ) {
                    DisableSelection {
                        Text(
                            text = block.codeLanguage.ifBlank { "CODE" }.uppercase(),
                            color = palette.inkMuted,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f)
                        )
                    }
                    Icon(
                        imageVector = Icons.Rounded.ContentCopy,
                        contentDescription = "Copy code",
                        tint = palette.inkSecondary,
                        modifier = Modifier
                            .size(14.dp)
                            .clickable { onCopyCode(block.codeText) }
                    )
                }
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .excludeFromShellHorizontalGesture()
                        .horizontalScroll(rememberScrollState())
                ) {
                    Text(
                        text = block.codeText,
                        color = palette.inkPrimary,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                        fontFamily = FontFamily.Monospace,
                        modifier = Modifier.padding(11.dp)
                    )
                }
            }
        }

        MdBlockKind.TABLE -> {
            val columnWidths = remember(block.tableRows) {
                val count = block.tableRows.maxOfOrNull { it.size } ?: 0
                List(count) { column ->
                    val longest = block.tableRows.maxOfOrNull { row ->
                        row.getOrNull(column)?.sumOf { it.text.length } ?: 0
                    } ?: 0
                    (longest * 10 + 20).coerceIn(100, 220).dp
                }
            }
            val hScroll = rememberScrollState()
            Column(
                modifier = Modifier
                    .excludeFromShellHorizontalGesture()
                    .horizontalScroll(hScroll)
                    .background(palette.elevatedSurface.copy(alpha = 0.7f), RoundedCornerShape(10.dp))
                    .border(0.75.dp, palette.hairLine, RoundedCornerShape(10.dp))
                    .clip(RoundedCornerShape(10.dp))
            ) {
                block.tableRows.forEachIndexed { rIdx, row ->
                    Row(
                        modifier = Modifier
                            .background(when {
                                rIdx == 0 -> palette.hairLine.copy(alpha = 0.65f)
                                rIdx % 2 == 0 -> palette.hairLine.copy(alpha = 0.2f)
                                else -> Color.Transparent
                            })
                    ) {
                        row.forEachIndexed { column, cellSpans ->
                            MdSpanText(
                                spans = cellSpans,
                                baseSizeSp = 13f,
                                lineHeightSp = 18.5f,
                                forceBold = rIdx == 0,
                                palette = palette,
                                token = token,
                                baseUrl = baseUrl,
                                modifier = Modifier
                                    .width(columnWidths[column])
                                    .padding(horizontal = 10.dp, vertical = 7.dp)
                            )
                        }
                    }
                    if (rIdx < block.tableRows.lastIndex) {
                        Box(modifier = Modifier.fillMaxWidth().height(0.75.dp).background(palette.hairLine))
                    }
                }
            }
        }

        MdBlockKind.IMAGE -> {
            val resolved = remember(block.imageUrl, baseUrl) {
                DragonClawHelpers.resolveImageSourceUrl(baseUrl, block.imageUrl).ifBlank { block.imageUrl }
            }
            val altTitle = remember(block.imageAlt, block.imageUrl) {
                block.imageAlt.ifBlank { DragonClawHelpers.basename(block.imageUrl) }
            }
            if (resolved.isNotBlank()) {
                DisableSelection {
                    AuthenticatedRemoteImageCard(
                        urlString = resolved,
                        altText = altTitle,
                        token = token,
                        cornerRadius = 14.dp,
                        contentScale = ContentScale.Fit,
                        adaptiveMaxWidth = 232.dp,
                        onClick = { onTapImage(resolved, altTitle) }
                    )
                }
            }
        }

        MdBlockKind.AUDIO -> {
            val resolved = remember(block.audioUrl, baseUrl) {
                DragonClawHelpers.resolveImageSourceUrl(baseUrl, block.audioUrl).ifBlank { block.audioUrl }
            }
            if (resolved.isNotBlank()) {
                DisableSelection {
                    AuthenticatedAudioPlayerCard(
                        urlString = resolved,
                        title = block.audioTitle,
                        token = token,
                        baseUrl = baseUrl,
                        palette = palette
                    )
                }
            }
        }
    }
}

@Suppress("DEPRECATION")
@Composable
private fun MdSpanText(
    spans: List<MdSpan>,
    baseSizeSp: Float,
    lineHeightSp: Float,
    forceBold: Boolean,
    palette: DragonClawPalette,
    token: String = "",
    baseUrl: String = "",
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val uriHandler = LocalUriHandler.current
    val hasWebLinks = remember(spans) { spans.any { it.kind == MdSpanKind.WEB_LINK && !it.url.isNullOrBlank() } }
    val annotated = remember(spans, baseSizeSp, forceBold, palette) {
        buildMdAnnotatedString(spans, baseSizeSp, forceBold, palette)
    }
    val textStyle = TextStyle(
        color = palette.inkPrimary,
        fontSize = baseSizeSp.sp,
        lineHeight = lineHeightSp.sp
    )

    if (!hasWebLinks) {
        Text(text = annotated, style = textStyle, modifier = modifier)
        return
    }

    fun openLink(rawUrl: String) {
        val resolved = DragonClawHelpers.resolveImageSourceUrl(baseUrl, rawUrl).ifBlank { rawUrl }
        if (DragonClawHelpers.isPlatformAgentFileUrl(resolved, baseUrl)) {
            scope.launch {
                AndroidPlatformAssetDownloader.downloadAndSaveFile(context, resolved, token, baseUrl)
                    .onSuccess { savedName ->
                        Toast.makeText(context, "已保存到下载：$savedName", Toast.LENGTH_SHORT).show()
                    }
                    .onFailure { err ->
                        Toast.makeText(context, "下载失败：${err.message ?: "未知错误"}", Toast.LENGTH_SHORT).show()
                    }
            }
        } else {
            runCatching { uriHandler.openUri(resolved) }
        }
    }

    // ClickableText cannot be selected. Only a short tap opens the link; a long press is left to the selection.
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    Text(
        text = annotated,
        style = textStyle,
        onTextLayout = { layout = it },
        modifier = modifier.pointerInput(annotated, baseUrl, token) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                val up = waitForUpOrCancellation() ?: return@awaitEachGesture
                if (up.uptimeMillis - down.uptimeMillis >= viewConfiguration.longPressTimeoutMillis) return@awaitEachGesture
                val result = layout ?: return@awaitEachGesture
                val offset = result.getOffsetForPosition(up.position)
                annotated.getStringAnnotations(tag = "URL", start = offset, end = offset)
                    .firstOrNull()
                    ?.let {
                        up.consume()
                        openLink(it.item)
                    }
            }
        }
    )
}

private fun buildMdAnnotatedString(
    spans: List<MdSpan>,
    baseSizeSp: Float,
    forceBold: Boolean,
    palette: DragonClawPalette
): AnnotatedString = buildAnnotatedString {
    val codeBg = if (palette.isDark) Color(0xFF2E3340) else Color(0xFFE7EDF4)
    val chipBg = if (palette.isDark) Color(0xFF1D293B) else Color(0xFFE5EFFC)
    val chipFg = if (palette.isDark) Color(0xFF9AC5FF) else Color(0xFF1656AD)
    val codeFg = if (palette.isDark) Color(0xFFE5ECF6) else Color(0xFF1E2D3D)

    spans.forEach { span ->
        val bold = forceBold || span.isBold || span.kind == MdSpanKind.BOLD
        val fontStyle = if (span.isItalic || span.kind == MdSpanKind.ITALIC) FontStyle.Italic else FontStyle.Normal
        when (span.kind) {
            MdSpanKind.CODE -> {
                withStyle(
                    SpanStyle(
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Medium,
                        fontSize = (baseSizeSp - 1.2f).coerceAtLeast(11.5f).sp,
                        color = codeFg,
                        background = codeBg
                    )
                ) {
                    append("\u202F${span.text}\u202F")
                }
            }

            MdSpanKind.SYMBOL_CHIP -> {
                val badge = span.badge
                if (!badge.isNullOrEmpty()) {
                    val badgeTint = when (badge) {
                        "PY" -> Color(0xFF2EA969)
                        "JS", "TS" -> Color(0xFFD69A1F)
                        "KT", "SW" -> Color(0xFFDE663B)
                        else -> palette.accentStrong
                    }
                    withStyle(
                        SpanStyle(
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold,
                            fontSize = (baseSizeSp - 3.5f).coerceAtLeast(9.5f).sp,
                            color = badgeTint,
                            background = chipBg
                        )
                    ) {
                        append("\u202F$badge ")
                    }
                } else {
                    withStyle(SpanStyle(background = chipBg)) {
                        append("\u202F")
                    }
                }
                withStyle(
                    SpanStyle(
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = (baseSizeSp - 1.2f).coerceAtLeast(11.5f).sp,
                        color = chipFg,
                        background = chipBg
                    )
                ) {
                    append("${span.text}\u202F")
                }
            }

            MdSpanKind.WEB_LINK -> {
                val url = span.url.orEmpty()
                if (url.isNotBlank()) pushStringAnnotation(tag = "URL", annotation = url)
                withStyle(
                    SpanStyle(
                        color = palette.accentStrong,
                        fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Medium,
                        fontStyle = fontStyle,
                        textDecoration = TextDecoration.Underline
                    )
                ) {
                    append(span.text)
                }
                if (url.isNotBlank()) pop()
            }

            MdSpanKind.PLAIN, MdSpanKind.BOLD, MdSpanKind.ITALIC -> {
                withStyle(
                    SpanStyle(
                        color = palette.inkPrimary,
                        fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal,
                        fontStyle = fontStyle
                    )
                ) {
                    append(span.text)
                }
            }
        }
    }
}

@Composable
private fun SilkyThinkingWaveBars(
    color: Color,
    barCount: Int = 4,
    maxBarHeight: Float = 11f
) {
    val transition = rememberInfiniteTransition(label = "thinkingWave")
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = (2.0 * PI).toFloat(),
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1400, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "thinkingWavePhase"
    )
    val minBarHeight = 3.5f
    Row(
        horizontalArrangement = Arrangement.spacedBy(2.5.dp),
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.height(maxBarHeight.dp)
    ) {
        for (index in 0 until barCount) {
            val wave = ((sin(phase.toDouble() - index * 0.85) + 1.0) * 0.5).toFloat()
            val barHeight = minBarHeight + (maxBarHeight - minBarHeight) * wave
            Box(
                modifier = Modifier
                    .width(2.5.dp)
                    .height(barHeight.dp)
                    .clip(CircleShape)
                    .background(color.copy(alpha = 0.45f + 0.55f * wave))
            )
        }
    }
}

@Composable
private fun ChatShimmerSkeleton(modifier: Modifier = Modifier) {
    val palette = LocalDragonClawPalette.current
    val transition = rememberInfiniteTransition(label = "chatShimmer")
    val shift by transition.animateFloat(
        initialValue = -320f,
        targetValue = 980f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1250, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "shimmerShift"
    )
    val baseColor = palette.inkMuted.copy(alpha = if (palette.isDark) 0.22f else 0.14f)
    val highlightColor = Color.White.copy(alpha = if (palette.isDark) 0.22f else 0.70f)
    val shimmerBrush = Brush.linearGradient(
        colors = listOf(baseColor, highlightColor, baseColor),
        start = Offset(shift - 220f, 0f),
        end = Offset(shift + 220f, 180f)
    )

    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(18.dp)
    ) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Box(
                modifier = Modifier
                    .width(172.dp)
                    .height(40.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(shimmerBrush)
            )
        }
        AssistantSkeletonCard(shimmerBrush, listOf(0.92f, 0.78f, 0.54f))
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Box(
                modifier = Modifier
                    .width(134.dp)
                    .height(36.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(shimmerBrush)
            )
        }
        AssistantSkeletonCard(shimmerBrush, listOf(0.86f, 0.62f))
    }
}

@Composable
private fun AssistantSkeletonCard(shimmerBrush: Brush, lineRatios: List<Float>) {
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(
            modifier = Modifier
                .size(28.dp)
                .clip(CircleShape)
                .background(shimmerBrush)
        )
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Box(
                modifier = Modifier
                    .width(92.dp)
                    .height(12.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(shimmerBrush)
            )
            LiquidGlassSurface(shape = RoundedCornerShape(18.dp), elevation = 2.dp) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(9.dp)
                ) {
                    lineRatios.forEach { ratio ->
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(ratio)
                                .height(14.dp)
                                .clip(RoundedCornerShape(7.dp))
                                .background(shimmerBrush)
                        )
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(modifier = Modifier.width(64.dp).height(26.dp).clip(CircleShape).background(shimmerBrush))
                Box(modifier = Modifier.width(64.dp).height(26.dp).clip(CircleShape).background(shimmerBrush))
            }
        }
    }
}

@Composable
fun VoiceConversationOverlay(vm: DragonClawViewModel) {
    val palette = LocalDragonClawPalette.current
    val context = LocalContext.current
    val lang = vm.language
    val phase = vm.voiceChatPhase
    val audioRoute = vm.voiceAudioRoute
    val hasHeadset = vm.hasExternalVoiceHeadset

    val liveAssistantText = remember(vm.messages.lastOrNull()?.content, vm.voiceChatAssistantTranscript, phase) {
        val lastModel = vm.messages.lastOrNull()?.takeIf { !it.isUser }?.content.orEmpty()
        if ((phase == VoiceChatPhase.THINKING || phase == VoiceChatPhase.SPEAKING) && lastModel.isNotBlank()) {
            MarkdownParser.toSpeechText(lastModel).ifBlank { lastModel }
        } else {
            vm.voiceChatAssistantTranscript
        }
    }

    val statusTitle = when (phase) {
        VoiceChatPhase.LISTENING ->
            if (vm.voiceChatHasSpeech) tr(lang, "正在聆听…", "Listening…")
            else tr(lang, "请开始说话", "Speak now")
        VoiceChatPhase.TRANSCRIBING -> tr(lang, "正在识别…", "Transcribing…")
        VoiceChatPhase.THINKING -> tr(lang, "思考中…", "Thinking…")
        VoiceChatPhase.SPEAKING -> tr(lang, "正在回复…", "Speaking…")
        VoiceChatPhase.PAUSED, VoiceChatPhase.IDLE -> tr(lang, "已暂停", "Paused")
    }

    val routeIcon = when (audioRoute) {
        VoiceAudioRoute.SPEAKER -> Icons.AutoMirrored.Rounded.VolumeUp
        VoiceAudioRoute.EARPIECE -> if (hasHeadset) Icons.Rounded.Headphones else Icons.Rounded.PhoneInTalk
        VoiceAudioRoute.MUTED -> Icons.AutoMirrored.Rounded.VolumeOff
    }
    val routeLabel = when (audioRoute) {
        VoiceAudioRoute.SPEAKER -> tr(lang, "免提", "Speaker")
        VoiceAudioRoute.EARPIECE -> if (hasHeadset) tr(lang, "耳机", "Headset") else tr(lang, "听筒", "Earpiece")
        VoiceAudioRoute.MUTED -> tr(lang, "静音", "Muted")
    }

    val pulseTransition = rememberInfiniteTransition(label = "voiceOrbPulse")
    val pulseScale by pulseTransition.animateFloat(
        initialValue = 0.96f,
        targetValue = 1.12f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 900),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulseScale"
    )
    val animatedMicScale by animateFloatAsState(
        targetValue = 0.94f + vm.voiceChatAudioLevel * 0.34f,
        animationSpec = tween(durationMillis = 110),
        label = "micOrbScale"
    )
    val orbScale = when (phase) {
        VoiceChatPhase.LISTENING -> animatedMicScale
        VoiceChatPhase.SPEAKING, VoiceChatPhase.THINKING -> pulseScale
        VoiceChatPhase.TRANSCRIBING -> 1.03f
        VoiceChatPhase.PAUSED, VoiceChatPhase.IDLE -> 0.92f
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null
            ) {}
    ) {
        DragonClawBackdrop {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier
                    .fillMaxSize()
                    .windowInsetsPadding(WindowInsets.systemBars)
                    .padding(horizontal = 20.dp)
                    .padding(top = 14.dp, bottom = 26.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    var showVoiceMenu by remember { mutableStateOf(false) }
                    Box {
                        LiquidGlassSurface(
                            shape = CircleShape,
                            elevation = 3.dp,
                            onClick = { showVoiceMenu = true }
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .clip(CircleShape)
                                        .background(if (phase == VoiceChatPhase.PAUSED) palette.inkMuted else palette.accentStrong)
                                )
                                Spacer(Modifier.width(7.dp))
                                Text(
                                    text = vm.activeModelDisplayName,
                                    color = palette.inkPrimary,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.widthIn(max = 145.dp)
                                )
                                Spacer(Modifier.width(5.dp))
                                Text(
                                    text = "· ${vm.selectedVoiceDisplayName}",
                                    color = palette.accentStrong,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1
                                )
                                Icon(
                                    Icons.Rounded.KeyboardArrowDown,
                                    contentDescription = null,
                                    tint = palette.accentStrong,
                                    modifier = Modifier.size(14.dp)
                                )
                            }
                        }

                        DropdownMenu(
                            expanded = showVoiceMenu,
                            onDismissRequest = { showVoiceMenu = false },
                            modifier = Modifier.background(palette.elevatedSurface)
                        ) {
                            if (vm.readAloudVoices.isNotEmpty()) {
                                vm.readAloudVoices.forEach { voice ->
                                    DropdownMenuItem(
                                        text = {
                                            Text(
                                                text = voice.localizedLabel(lang),
                                                color = if (vm.selectedVoicePersona == voice.id) palette.accentStrong else palette.inkPrimary,
                                                fontSize = 13.sp,
                                                fontWeight = if (vm.selectedVoicePersona == voice.id) FontWeight.SemiBold else FontWeight.Normal
                                            )
                                        },
                                        trailingIcon = {
                                            if (vm.selectedVoicePersona == voice.id) {
                                                Icon(
                                                    Icons.Rounded.Check,
                                                    contentDescription = null,
                                                    tint = palette.accentStrong,
                                                    modifier = Modifier.size(16.dp)
                                                )
                                            }
                                        },
                                        onClick = {
                                            vm.updateVoicePersona(voice.id)
                                            showVoiceMenu = false
                                        }
                                    )
                                }
                            } else {
                                VoicePersonaCatalog.presets.forEach { preset ->
                                    DropdownMenuItem(
                                        text = {
                                            Text(
                                                text = preset.localizedLabel(lang),
                                                color = if (vm.selectedVoicePersona == preset.id) palette.accentStrong else palette.inkPrimary,
                                                fontSize = 13.sp,
                                                fontWeight = if (vm.selectedVoicePersona == preset.id) FontWeight.SemiBold else FontWeight.Normal
                                            )
                                        },
                                        trailingIcon = {
                                            if (vm.selectedVoicePersona == preset.id) {
                                                Icon(
                                                    Icons.Rounded.Check,
                                                    contentDescription = null,
                                                    tint = palette.accentStrong,
                                                    modifier = Modifier.size(16.dp)
                                                )
                                            }
                                        },
                                        onClick = {
                                            vm.updateVoicePersona(preset.id)
                                            showVoiceMenu = false
                                        }
                                    )
                                }
                            }
                        }
                    }

                    Spacer(Modifier.weight(1f))

                    LiquidGlassSurface(
                        shape = CircleShape,
                        elevation = 3.dp,
                        onClick = { vm.cycleVoiceAudioRoute(context) }
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                        ) {
                            Icon(
                                imageVector = routeIcon,
                                contentDescription = routeLabel,
                                tint = if (audioRoute == VoiceAudioRoute.MUTED) palette.inkMuted else palette.accentStrong,
                                modifier = Modifier.size(16.dp)
                            )
                            Text(
                                text = routeLabel,
                                color = if (audioRoute == VoiceAudioRoute.MUTED) palette.inkMuted else palette.accentStrong,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1
                            )
                        }
                    }
                }

                Spacer(Modifier.weight(1f))

                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier.size(220.dp)
                ) {
                    if (phase == VoiceChatPhase.LISTENING) {
                        val samples = vm.voiceWaveformSamples
                        val level = vm.voiceChatAudioLevel
                        val haloColor = palette.accentStrong
                        Canvas(Modifier.size(280.dp)) {
                            val radius = size.minDimension * 0.32f
                            val current = ((level - 0.12f) / 0.88f).coerceIn(0f, 1f)
                            repeat(64) { index ->
                                val sampleIndex = if (index < 32) index else 63 - index
                                val amplitude = ((samples[sampleIndex] - 0.12f) / 0.88f).coerceIn(0f, 1f)
                                val angle = index * kotlin.math.PI * 2 / 64 - kotlin.math.PI / 2
                                val direction = Offset(kotlin.math.cos(angle).toFloat(), kotlin.math.sin(angle).toFloat())
                                val length = (3 + amplitude * 26 + current * 12).dp.toPx()
                                drawLine(
                                    color = haloColor.copy(alpha = 0.22f + amplitude * 0.55f),
                                    start = center + direction * radius,
                                    end = center + direction * (radius + length),
                                    strokeWidth = 3.dp.toPx(), cap = StrokeCap.Round
                                )
                            }
                        }
                    }
                    Box(
                        modifier = Modifier
                            .size(210.dp)
                            .scale(orbScale * 1.12f)
                            .clip(CircleShape)
                            .background(
                                Brush.radialGradient(
                                    colors = listOf(
                                        palette.accent.copy(alpha = 0.28f),
                                        palette.accentStrong.copy(alpha = 0.03f)
                                    )
                                )
                            )
                    )
                    Surface(
                        shape = CircleShape,
                        color = palette.accentStrong,
                        shadowElevation = 14.dp,
                        onClick = {
                            when (phase) {
                                VoiceChatPhase.SPEAKING, VoiceChatPhase.THINKING -> vm.interruptAndListenInVoiceChat()
                                VoiceChatPhase.LISTENING -> vm.submitVoiceConversationTurn()
                                else -> vm.toggleVoiceChatPause()
                            }
                        },
                        modifier = Modifier
                            .size(132.dp)
                            .scale(orbScale)
                    ) {
                        Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                            Image(
                                painter = painterResource(id = R.drawable.dragon_claw_avatar),
                                contentDescription = "Dragon Claw Voice Orb",
                                modifier = Modifier
                                    .size(92.dp)
                                    .clip(CircleShape)
                            )
                        }
                    }
                }

                Spacer(Modifier.height(14.dp))

                Text(
                    text = statusTitle,
                    color = palette.inkPrimary,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.Bold
                )
                if (phase == VoiceChatPhase.SPEAKING || phase == VoiceChatPhase.THINKING) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = tr(lang, "轻触头像可打断", "Tap avatar to interrupt"),
                        color = palette.inkMuted,
                        fontSize = 11.5.sp,
                        textAlign = TextAlign.Center
                    )
                }

                Spacer(Modifier.height(14.dp))

                Column(
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 200.dp)
                        .verticalScroll(rememberScrollState())
                ) {
                    vm.voiceChatErrorText?.takeIf { it.isNotBlank() }?.let { err ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(palette.danger.copy(alpha = 0.10f), RoundedCornerShape(12.dp))
                                .padding(10.dp)
                        ) {
                            Icon(Icons.Rounded.Warning, contentDescription = null, tint = palette.danger, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(err, color = palette.danger, fontSize = 12.sp)
                        }
                    }

                    if (vm.voiceChatUserTranscript.isNotBlank()) {
                        LiquidGlassSurface(
                            shape = RoundedCornerShape(16.dp),
                            tint = palette.accent,
                            tintAlpha = 0.10f,
                            elevation = 2.dp,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(12.dp)) {
                                Text(tr(lang, "你", "You"), color = palette.accentStrong, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                Spacer(Modifier.height(3.dp))
                                Text(vm.voiceChatUserTranscript, color = palette.inkPrimary, fontSize = 14.sp, lineHeight = 20.sp)
                            }
                        }
                    }

                    if (liveAssistantText.isNotBlank()) {
                        LiquidGlassSurface(
                            shape = RoundedCornerShape(16.dp),
                            elevation = 2.dp,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(12.dp)) {
                                Text("Dragon Claw", color = palette.inkMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                Spacer(Modifier.height(3.dp))
                                Text(liveAssistantText, color = palette.inkPrimary, fontSize = 14.sp, lineHeight = 21.sp)
                            }
                        }
                    }
                }

                Spacer(Modifier.weight(1f))
                Spacer(Modifier.height(12.dp))

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(24.dp),
                    modifier = Modifier.padding(bottom = 8.dp)
                ) {
                    LiquidGlassSurface(
                        shape = CircleShape,
                        elevation = 4.dp,
                        onClick = { vm.toggleVoiceChatPause() },
                        modifier = Modifier.size(56.dp)
                    ) {
                        Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                            Icon(
                                imageVector = if (phase == VoiceChatPhase.PAUSED) Icons.Rounded.Mic else Icons.Rounded.Pause,
                                contentDescription = "Pause or resume",
                                tint = palette.inkPrimary,
                                modifier = Modifier.size(22.dp)
                            )
                        }
                    }

                    when (phase) {
                        VoiceChatPhase.LISTENING -> {
                            Surface(
                                shape = CircleShape,
                                color = palette.accentStrong,
                                onClick = { vm.submitVoiceConversationTurn() },
                                modifier = Modifier.size(66.dp)
                            ) {
                                Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                                    Icon(Icons.Rounded.ArrowUpward, contentDescription = "Send speech", tint = Color.White, modifier = Modifier.size(24.dp))
                                }
                            }
                        }
                        VoiceChatPhase.SPEAKING, VoiceChatPhase.THINKING -> {
                            Surface(
                                shape = CircleShape,
                                color = palette.accentStrong,
                                onClick = { vm.interruptAndListenInVoiceChat() },
                                modifier = Modifier.size(66.dp)
                            ) {
                                Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                                    Icon(Icons.Rounded.FrontHand, contentDescription = "Interrupt", tint = Color.White, modifier = Modifier.size(24.dp))
                                }
                            }
                        }
                        else -> {
                            LiquidGlassSurface(shape = CircleShape, elevation = 4.dp, modifier = Modifier.size(66.dp)) {
                                Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                                    CircularProgressIndicator(strokeWidth = 2.5.dp, color = palette.accentStrong, modifier = Modifier.size(24.dp))
                                }
                            }
                        }
                    }

                    Surface(
                        shape = CircleShape,
                        color = palette.danger,
                        onClick = { vm.endVoiceConversation() },
                        modifier = Modifier.size(56.dp)
                    ) {
                        Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                            Icon(Icons.Rounded.Close, contentDescription = "End voice call", tint = Color.White, modifier = Modifier.size(22.dp))
                        }
                    }
                }
            }
        }
    }
}

/** 录音对话回复中的交互式“完整文字”区块：每段带时间戳一键试听 + 点击说话人打开标记/强化声纹弹窗。 */
@Composable
private fun RecordingTranscriptSection(
    recordingId: String,
    lines: List<RecordingTranscriptLine>,
    token: String,
    baseUrl: String,
    clipAudio: SettingsAudioPlayer?,
    palette: DragonClawPalette,
    language: String,
    onTapSpeaker: (RecordingTranscriptLine) -> Unit,
    onClipError: (String) -> Unit
) {
    val recordingUrl = remember(baseUrl, recordingId) {
        "${DragonClawHelpers.normalizeBaseUrl(baseUrl)}/api/device-recordings/$recordingId"
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text(
                text = tr(language, "完整文字", "Transcript"),
                color = palette.inkPrimary,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold
            )
            Text(
                text = tr(language, "点时间试听 · 点人名标记", "Tap time to listen · speaker to tag"),
                color = palette.inkMuted,
                fontSize = 11.sp
            )
        }

        Column(verticalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
            lines.forEach { line ->
                val clipKey = "chat-line:$recordingId:${line.index}"
                val isPlaying = clipAudio?.key == clipKey
                val isLoading = isPlaying && (clipAudio?.loading == true)
                val until = minOf(line.endSeconds, line.startSeconds + 15.0)

                Column(verticalArrangement = Arrangement.spacedBy(5.dp), modifier = Modifier.fillMaxWidth()) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Surface(
                            shape = CircleShape,
                            color = if (isPlaying) palette.accentStrong else palette.accent.copy(alpha = 0.12f),
                            onClick = {
                                clipAudio?.toggle(
                                    clipKey,
                                    recordingUrl,
                                    token,
                                    from = line.startSeconds,
                                    until = until
                                ) {
                                    onClipError(tr(language, "这段声音放不出来", "This audio cannot be played"))
                                }
                            }
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                            ) {
                                if (isLoading) {
                                    CircularProgressIndicator(
                                        strokeWidth = 1.6.dp,
                                        color = Color.White,
                                        modifier = Modifier.size(10.dp)
                                    )
                                } else {
                                    Icon(
                                        imageVector = if (isPlaying) Icons.Rounded.Stop else Icons.Rounded.PlayArrow,
                                        contentDescription = tr(language, "试听片段", "Play clip"),
                                        tint = if (isPlaying) Color.White else palette.accentStrong,
                                        modifier = Modifier.size(12.dp)
                                    )
                                }
                                Text(
                                    text = line.timeLabel,
                                    color = if (isPlaying) Color.White else palette.accentStrong,
                                    fontSize = 11.sp,
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }

                        if (line.speaker.isNotBlank()) {
                            val isUnknown = line.isUnknownSpeaker
                            val chipTint = if (isUnknown) palette.warning else palette.accentStrong
                            Surface(
                                shape = CircleShape,
                                color = chipTint.copy(alpha = if (isUnknown) 0.16f else 0.11f),
                                border = BorderStroke(0.7.dp, chipTint.copy(alpha = if (isUnknown) 0.45f else 0.25f)),
                                onClick = { onTapSpeaker(line) }
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp)
                                ) {
                                    Text(
                                        text = line.speaker,
                                        color = chipTint,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Icon(
                                        imageVector = Icons.Rounded.Edit,
                                        contentDescription = tr(language, "标记说话人", "Tag speaker"),
                                        tint = chipTint.copy(alpha = 0.85f),
                                        modifier = Modifier.size(11.dp)
                                    )
                                }
                            }
                        }
                    }

                    if (line.text.isNotBlank()) {
                        SelectionContainer {
                            Text(
                                text = line.text,
                                color = palette.inkPrimary,
                                fontSize = 14.sp,
                                lineHeight = 20.sp
                            )
                        }
                    }
                }
            }
        }
    }
}
