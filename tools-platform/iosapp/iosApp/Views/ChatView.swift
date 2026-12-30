import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import shared

struct ChatView: View {
    @Bindable var store: DragonClawStore

    @State private var speechManager = SpeechInputManager()
    @State private var voiceChat = VoiceChatController()
    @State private var showPhotoPicker = false
    @State private var showFileImporter = false
    @State private var showPlusMenu = false
    @State private var showCameraPicker = false
    @State private var showSkillsSheet = false
    @State private var skillQuery = ""
    @State private var showModelSheet = false
    @State private var modelQuery = ""
    @State private var lastAnchoredSessionGen = -1
    @State private var initialOpenSettled = false
    @State private var userInteractedSinceOpen = false
    @State private var isNearBottom = true
    @State private var anchorBeforePrependId: String? = nil
    @State private var selectedPhotoItems: [PhotosPickerItem] = []
    @State private var lightboxPayload: LightboxPayload? = nil
    @State private var sharedComments: SharedMessageComments?
    @State private var loadedCommentsSession: String?
    @State private var expandedCommentId: String?
    @State private var commentDraft: SharedCommentDraft?
    @State private var clipAudio = SettingsAudioPlayer()
    @State private var speakerTagTarget: ChatSpeakerTagTarget? = nil
    @State private var confirmClearDesktopDraft = false

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }
    private var sharedCommentSession: String? {
        guard store.activeDesktopSession == nil, store.sharing.isShared(store.currentSessionId) else { return nil }
        return store.currentSessionId
    }

    private var isWaitingForAiReply: Bool {
        let isGenerating = store.isStreaming || (store.activeDesktopBusy && store.activeDesktopSession != nil)
        guard isGenerating else { return false }
        guard let last = store.messages.last else { return true }
        if last.isUser { return true }
        return last.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            last.thinking.isEmpty &&
            last.toolCalls.isEmpty
    }

    private var starterPrompts: [String] {
        DragonClawHelpers.shared.filterStarterPrompts(
            suggestions: store.suggestions,
            language: lang,
            limit: 3
        )
    }

    var body: some View {
        ZStack {
            if store.messages.isEmpty && store.isLoadingSessionMessages {
                ScrollView(showsIndicators: false) {
                    ChatShimmerSkeletonView(palette: palette)
                        .padding(.horizontal, 14)
                        .padding(.top, 20)
                        .padding(.bottom, 20)
                }
            } else if store.messages.isEmpty {
                GeometryReader { geo in
                    ScrollView(showsIndicators: false) {
                        VStack(spacing: 0) {
                            Spacer(minLength: 16)
                            heroEmptyState
                            Spacer(minLength: 16)
                        }
                        .padding(.horizontal, 18)
                        .frame(maxWidth: .infinity, minHeight: geo.size.height)
                    }
                    .scrollDismissesKeyboard(.interactively)
                }
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(spacing: 16) {
                            if store.hasMoreOlderMessages || store.isLoadingOlderMessages {
                                HStack(spacing: 8) {
                                    if store.isLoadingOlderMessages {
                                        ProgressView().controlSize(.small)
                                        Text(L10n.tr(lang, zh: "正在加载更早消息...", en: "Loading earlier messages..."))
                                            .font(.caption)
                                            .foregroundStyle(palette.inkMuted)
                                    } else {
                                        Button {
                                            guard anchorBeforePrependId == nil else { return }
                                            anchorBeforePrependId = store.messages.first?.id
                                            store.loadOlderMessages()
                                        } label: {
                                            Label(
                                                L10n.tr(lang, zh: "加载更早消息", en: "Load earlier messages"),
                                                systemImage: "arrow.up.circle"
                                            )
                                            .font(.caption.weight(.medium))
                                            .foregroundStyle(palette.inkSecondary)
                                            .padding(.horizontal, 12)
                                            .padding(.vertical, 6)
                                        }
                                        .buttonStyle(.plain)
                                        .glassEffect(.regular.interactive(), in: Capsule())
                                    }
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 4)
                                .id("__older_history_sentinel__")
                                .onScrollVisibilityChange(threshold: 0.1) { visible in
                                    guard visible,
                                          initialOpenSettled,
                                          lastAnchoredSessionGen == store.chatOpenScrollGeneration,
                                          anchorBeforePrependId == nil,
                                          store.hasMoreOlderMessages,
                                          !store.isLoadingOlderMessages,
                                          !store.isLoadingSessionMessages else { return }
                                    anchorBeforePrependId = store.messages.first?.id
                                    store.loadOlderMessages()
                                }
                            }

                            ForEach(Array(store.messages.enumerated()), id: \.element.id) { index, message in
                                let isLastMessage = index == store.messages.count - 1
                                let isDesktopActiveTurn = store.activeDesktopSession != nil &&
                                    store.activeDesktopBusy &&
                                    isLastMessage &&
                                    !message.isUser
                                let recordingId: String? = (store.activeDesktopSession == nil && !message.isUser && index > 0 && store.messages[index - 1].isUser)
                                    ? DragonClawHelpers.shared.extractRecordingIdFromMessage(message: store.messages[index - 1])
                                    : nil
                                // 共享对话：每条消息标注发送账号（别人的提问 / 别人的 AI 回答 / 我）
                                VStack(alignment: message.isUser ? .trailing : .leading, spacing: 4) {
                                if store.activeDesktopSession == nil && store.sharing.isShared(store.currentSessionId) {
                                    SharedAuthorLabel(message: message, me: store.username, palette: palette, language: lang)
                                }
                                ChatBubbleRow(
                                    message: message,
                                    renderToken: message.renderKey,
                                    token: store.token,
                                    baseUrl: store.baseUrl,
                                    recordingId: recordingId,
                                    clipAudio: clipAudio,
                                    senderLabel: !message.isUser ? store.activeDesktopSession?.providerDisplayName() : nil,
                                    suppressActionFooter: isDesktopActiveTurn,
                                    showTurnWorkingIndicator: isDesktopActiveTurn,
                                    vote: store.voteForMessage(message.id),
                                    isForking: store.forkingMessageId == message.id,
                                    isSpeaking: store.speakingMessageId == message.id,
                                    isLoadingSpeech: store.loadingSpeechMessageId == message.id,
                                    isThinkingExpanded: Binding(
                                        get: { store.expandedThinkingIds.contains(message.id) },
                                        set: { expanded in
                                            if expanded {
                                                store.expandedThinkingIds.insert(message.id)
                                            } else {
                                                store.expandedThinkingIds.remove(message.id)
                                            }
                                        }
                                    ),
                                    isUserExpanded: Binding(
                                        get: { store.expandedUserMessageIds.contains(message.id) },
                                        set: { expanded in
                                            if expanded {
                                                store.expandedUserMessageIds.insert(message.id)
                                            } else {
                                                store.expandedUserMessageIds.remove(message.id)
                                            }
                                        }
                                    ),
                                    palette: palette,
                                    language: lang,
                                    onRetry: { store.retryLastPrompt() },
                                    onResend: { store.resendUserMessage(message) },
                                    onFork: { store.forkConversation(upToMessageId: message.id) },
                                    onVote: { rating in store.toggleMessageVote(messageId: message.id, rating: rating) },
                                    onToggleSpeak: message.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : {
                                        store.toggleSpeakMessage(message)
                                    },
                                    onTapRecordingSpeaker: { recId, line in
                                        clipAudio.stop()
                                        speakerTagTarget = ChatSpeakerTagTarget(recordingId: recId, line: line)
                                    },
                                    onRecordingClipError: { err in
                                        store.chatErrorBanner = err
                                    },
                                    onResolveApproval: { approval, decision, scope in
                                        store.submitApproval(
                                            messageId: message.id,
                                            approval: approval,
                                            decision: decision,
                                            scope: scope
                                        )
                                    },
                                    onOpenLightbox: { items, index in
                                        lightboxPayload = LightboxPayload(
                                            items: items,
                                            initialIndex: index,
                                            token: store.token
                                        )
                                    }
                                )
                                if let session = sharedCommentSession, loadedCommentsSession == session,
                                   let comments = sharedComments, let anchor = comments.anchorFor(messageId: message.id) {
                                    sharedCommentRow(comments.commentsFor(messageId: message.id), session: session, anchor: anchor, rightAligned: message.isUser)
                                }
                                }
                                .id(message.id)
                            }

                            if isWaitingForAiReply {
                                AssistantThinkingBubbleRow(
                                    senderLabel: store.activeDesktopSession?.providerDisplayName() ?? "Dragon Claw",
                                    palette: palette,
                                    language: lang
                                )
                                .id("__assistant_thinking_bubble__")
                                .transition(.opacity.combined(with: .move(edge: .bottom)))
                            }

                            Color.clear
                                .frame(height: 1)
                                .id("__chat_bottom_anchor__")
                                .onScrollVisibilityChange(threshold: 0.1) { visible in
                                    isNearBottom = visible
                                }
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                    }
                    .id(store.chatOpenScrollGeneration)
                    .scrollDismissesKeyboard(.interactively)
                    .onScrollPhaseChange { _, newPhase in
                        if newPhase.isScrolling {
                            userInteractedSinceOpen = true
                        }
                    }
                    .onAppear {
                        if !store.messages.isEmpty, lastAnchoredSessionGen != store.chatOpenScrollGeneration {
                            anchorToBottomOnOpen(proxy: proxy, generation: store.chatOpenScrollGeneration)
                        }
                    }
                    .onChange(of: store.chatOpenScrollGeneration) { _, newGen in
                        anchorBeforePrependId = nil
                        if !store.messages.isEmpty {
                            anchorToBottomOnOpen(proxy: proxy, generation: newGen)
                        } else {
                            lastAnchoredSessionGen = newGen
                            initialOpenSettled = false
                            userInteractedSinceOpen = false
                            isNearBottom = true
                        }
                    }
                    .onChange(of: store.messages.first?.id) { _, _ in
                        if let anchorId = anchorBeforePrependId {
                            DispatchQueue.main.async {
                                proxy.scrollTo(anchorId, anchor: .top)
                                anchorBeforePrependId = nil
                            }
                        }
                    }
                    .onChange(of: store.messages.last?.content) { _, _ in
                        if anchorBeforePrependId == nil,
                           !store.messages.isEmpty,
                           (isNearBottom || store.messages.last?.isUser == true) {
                            if !initialOpenSettled {
                                proxy.scrollTo("__chat_bottom_anchor__", anchor: .bottom)
                            } else {
                                withAnimation(.easeOut(duration: 0.16)) {
                                    proxy.scrollTo("__chat_bottom_anchor__", anchor: .bottom)
                                }
                            }
                        }
                    }
                    .onChange(of: store.messages.last?.id) { _, _ in
                        if anchorBeforePrependId == nil,
                           !store.messages.isEmpty,
                           (isNearBottom || store.messages.last?.isUser == true) {
                            if lastAnchoredSessionGen != store.chatOpenScrollGeneration || !initialOpenSettled {
                                lastAnchoredSessionGen = store.chatOpenScrollGeneration
                                proxy.scrollTo("__chat_bottom_anchor__", anchor: .bottom)
                            } else {
                                withAnimation(.easeOut(duration: 0.16)) {
                                    proxy.scrollTo("__chat_bottom_anchor__", anchor: .bottom)
                                }
                            }
                        }
                    }
                    .onChange(of: isWaitingForAiReply) { _, waiting in
                        if waiting {
                            withAnimation(.easeOut(duration: 0.2)) {
                                proxy.scrollTo("__chat_bottom_anchor__", anchor: .bottom)
                            }
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay {
            if showPlusMenu {
                Color.black.opacity(0.001)
                    .ignoresSafeArea()
                    .contentShape(Rectangle())
                    .onTapGesture {
                        withAnimation(.spring(response: 0.22, dampingFraction: 0.86)) {
                            showPlusMenu = false
                        }
                    }
            }
        }
        .safeAreaInset(edge: .bottom) {
            floatingLiquidComposer
                .padding(.horizontal, 12)
                .padding(.bottom, 8)
                .padding(.top, 4)
        }
        .photosPicker(
            isPresented: $showPhotoPicker,
            selection: $selectedPhotoItems,
            maxSelectionCount: 5,
            matching: .images
        )
        .onChange(of: selectedPhotoItems) { _, newItems in
            guard !newItems.isEmpty else { return }
            Task {
                var drafts: [UploadAttachmentDraft] = []
                for (index, item) in newItems.enumerated() {
                    if let data = try? await item.loadTransferable(type: Data.self) {
                        let name = "image_\(Int(Date().timeIntervalSince1970))_\(index).jpg"
                        drafts.append(
                            UploadAttachmentDraft(
                                fileName: name,
                                mimeType: "image/jpeg",
                                bytes: IosInteropKt.nsDataToByteArray(data: data)
                            )
                        )
                    }
                }
                selectedPhotoItems.removeAll()
                if !drafts.isEmpty {
                    store.uploadAttachments(drafts)
                }
            }
        }
        .fileImporter(
            isPresented: $showFileImporter,
            allowedContentTypes: [.data, .text, .spreadsheet, .commaSeparatedText, .json, .image],
            allowsMultipleSelection: true
        ) { result in
            guard case .success(let urls) = result else { return }
            Task {
                var drafts: [UploadAttachmentDraft] = []
                for url in urls.prefix(5) {
                    let accessed = url.startAccessingSecurityScopedResource()
                    defer { if accessed { url.stopAccessingSecurityScopedResource() } }
                    if let data = try? Data(contentsOf: url) {
                        drafts.append(
                            UploadAttachmentDraft(
                                fileName: url.lastPathComponent,
                                mimeType: "application/octet-stream",
                                bytes: IosInteropKt.nsDataToByteArray(data: data)
                            )
                        )
                    }
                }
                if !drafts.isEmpty {
                    store.uploadAttachments(drafts)
                }
            }
        }
        .sheet(isPresented: $showCameraPicker) {
            CameraCapturePicker { data in
                let draft = UploadAttachmentDraft(
                    fileName: "camera_\(Int(Date().timeIntervalSince1970)).jpg",
                    mimeType: "image/jpeg",
                    bytes: IosInteropKt.nsDataToByteArray(data: data)
                )
                store.uploadAttachments([draft])
            }
            .ignoresSafeArea()
        }
        .sheet(isPresented: $showSkillsSheet) {
            skillsPickerSheet
                .preferredColorScheme(store.colorScheme)
                .environment(\.colorScheme, store.colorScheme)
        }
        .sheet(isPresented: $showModelSheet) {
            modelSelectorSheet
                .preferredColorScheme(store.colorScheme)
                .environment(\.colorScheme, store.colorScheme)
        }
        .sheet(item: $commentDraft) { draft in
            SharedCommentComposer(language: lang) { body in
                guard sharedCommentSession == draft.sessionId else { throw CancellationError() }
                _ = try await store.sdk.api.addSharedMessageComment(token: store.token, sessionId: draft.sessionId, anchor: draft.anchor, body: body)
                await refreshSharedComments(draft.sessionId)
            }
            .preferredColorScheme(store.colorScheme)
        }
        .sheet(item: $speakerTagTarget, onDismiss: { clipAudio.stop() }) { target in
            ChatRecordingSpeakerSheet(
                store: store,
                audio: clipAudio,
                recordingId: target.recordingId,
                line: target.line
            ) { message in
                clipAudio.stop()
                store.showTransientStatusBanner(message)
                store.refreshActiveSessionMessagesQuietly()
            }
            .preferredColorScheme(store.colorScheme)
            .environment(\.colorScheme, store.colorScheme)
        }
        .onChange(of: store.currentSessionId) { _, _ in
            clipAudio.stop()
        }
        .onDisappear {
            clipAudio.stop()
        }
        .alert(
            L10n.tr(lang, zh: "清空桌面草稿并发送？", en: "Clear desktop draft and send?"),
            isPresented: $confirmClearDesktopDraft
        ) {
            Button(L10n.tr(lang, zh: "取消", en: "Cancel"), role: .cancel) {}
            Button(L10n.tr(lang, zh: "清空并发送", en: "Clear & Send"), role: .destructive) {
                store.resolveDesktopDraftConflict(action: "clear")
            }
        } message: {
            let preview = store.desktopDraftConflict?.draft.text ?? ""
            Text(
                L10n.tr(
                    lang,
                    zh: "这段内容会从桌面输入框删除，不能恢复：\n\n\(preview)",
                    en: "This text will be deleted from the desktop input and cannot be restored:\n\n\(preview)"
                )
            )
        }
        .task(id: sharedCommentSession) {
            sharedComments = nil
            loadedCommentsSession = nil
            expandedCommentId = nil
            guard let session = sharedCommentSession else { return }
            while !Task.isCancelled {
                await refreshSharedComments(session)
                try? await Task.sleep(for: .seconds(12))
            }
        }
        .fullScreenCover(isPresented: $voiceChat.isPresented) {
            VoiceConversationModal(voiceChat: voiceChat, store: store)
        }
        .fullScreenCover(item: $lightboxPayload) { payload in
            ImageLightboxOverlay(payload: payload)
                .presentationBackground(.clear)
        }
        .onChange(of: speechManager.errorMessage) { _, err in
            if let err, !err.isEmpty {
                store.chatErrorBanner = err
            }
        }
    }

    private func refreshSharedComments(_ session: String) async {
        guard let result = try? await store.sdk.api.getSharedMessageComments(token: store.token, sessionId: session),
              sharedCommentSession == session, !Task.isCancelled else { return }
        sharedComments = result
        loadedCommentsSession = session
    }

    private func sharedCommentRow(_ comments: [SharedMessageComment], session: String, anchor: String, rightAligned: Bool) -> some View {
        VStack(alignment: rightAligned ? .trailing : .leading, spacing: 5) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 5) {
                    ForEach(comments, id: \.id) { comment in
                        Button {
                            withAnimation(.easeInOut(duration: 0.2)) {
                                expandedCommentId = expandedCommentId == comment.id ? nil : comment.id
                            }
                        } label: {
                            HStack(spacing: 4) {
                                Text(comment.displayName).fontWeight(.semibold).lineLimit(1)
                                Text(comment.body).lineLimit(1)
                                Image(systemName: expandedCommentId == comment.id ? "chevron.up" : "chevron.down")
                            }
                            .frame(maxWidth: 150)
                        }
                        .buttonStyle(.glass)
                    }
                    Button {
                        commentDraft = SharedCommentDraft(sessionId: session, anchor: anchor)
                    } label: {
                        Image(systemName: "bubble.left")
                    }
                    .buttonStyle(.glass)
                    .accessibilityLabel(L10n.tr(lang, zh: "添加评论", en: "Add comment"))
                }
                .font(.caption2)
                .frame(minWidth: 0, maxWidth: .infinity, alignment: rightAligned ? .trailing : .leading)
            }
            .defaultScrollAnchor(rightAligned ? .trailing : .leading)
            .dragonClawExcludeHorizontalSwipe()
            if let comment = comments.first(where: { $0.id == expandedCommentId }) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(comment.displayName).font(.caption.bold())
                    if !comment.quote.isEmpty {
                        Text(comment.quote).font(.caption).foregroundStyle(palette.inkMuted)
                    }
                    SelectableTextView(comment.body, size: 16, color: palette.inkPrimary)
                }
                .padding(10)
                .background(palette.elevatedSurface, in: RoundedRectangle(cornerRadius: 12))
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    private var heroEmptyState: some View {
        VStack(spacing: 24) {
            VStack(spacing: 12) {
                Image("DragonClawAvatar")
                    .resizable()
                    .scaledToFill()
                    .frame(width: 72, height: 72)
                    .clipShape(Circle())
                    .padding(6)
                    .glassEffect(.regular, in: .circle)

                Text(L10n.tr(lang, zh: "Dragon Claw，让想法落地", en: "Dragon Claw, from idea to done"))
                    .font(.system(size: 21, weight: .bold, design: .rounded))
                    .foregroundStyle(palette.inkPrimary)
                    .multilineTextAlignment(.center)

                Text(store.identity.localizedSlogan(language: lang))
                    .font(.system(size: 12.5))
                    .foregroundStyle(palette.inkMuted)
                    .multilineTextAlignment(.center)
            }

            if !starterPrompts.isEmpty {
                VStack(alignment: .leading, spacing: 9) {
                    Text(L10n.tr(lang, zh: "快速提问", en: "Suggested Prompts"))
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(palette.inkMuted)
                        .padding(.leading, 4)

                    ForEach(starterPrompts, id: \.self) { prompt in
                        Button {
                            store.sendPrompt(prompt)
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "sparkles")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(palette.accentStrong)
                                Text(prompt)
                                    .font(.system(size: 13))
                                    .foregroundStyle(palette.inkPrimary)
                                    .lineLimit(1)
                                    .truncationMode(.tail)
                                    .multilineTextAlignment(.leading)
                                Spacer()
                                Image(systemName: "arrow.up.right")
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(palette.inkMuted)
                            }
                            .padding(.horizontal, 13)
                            .padding(.vertical, 10)
                            .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .glassEffect(.regular.interactive(), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                }
            }
        }
    }

    private var modelSelectorSheet: some View {
        let desktop = store.activeDesktopSession
        let desktopModels = desktop.flatMap { store.desktopModelsByProvider[$0.provider] } ?? []
        let trimmedQuery = modelQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let filteredDesktopModels = desktopModels.filter { item in
            trimmedQuery.isEmpty ||
            item.name.lowercased().contains(trimmedQuery) ||
            item.id.lowercased().contains(trimmedQuery)
        }
        let filteredRegularModels = store.models.filter { item in
            trimmedQuery.isEmpty ||
            item.name.lowercased().contains(trimmedQuery) ||
            item.id.lowercased().contains(trimmedQuery)
        }
        let defaultTitle = desktop != nil
            ? L10n.tr(lang, zh: "默认（沿用客户端）", en: "Default (Agent Client)")
            : L10n.tr(lang, zh: "系统推荐模型", en: "Default Model")
        let defaultSubtitle = desktop != nil
            ? L10n.tr(lang, zh: "跟随桌面端当前激活配置", en: "Follow active desktop client setting")
            : L10n.tr(lang, zh: "由 Dragon Claw 自动挑选可用模型", en: "Let Dragon Claw pick automatically")
        let isDefaultSelected = desktop != nil
            ? store.activeDesktopSelectedModel.isEmpty
            : store.selectedModelId.isEmpty

        return NavigationStack {
            VStack(spacing: 12) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 13.5))
                        .foregroundStyle(palette.inkMuted)
                    TextField(
                        L10n.tr(lang, zh: "搜索模型...", en: "Search models..."),
                        text: $modelQuery
                    )
                    .font(.subheadline)
                    .foregroundStyle(palette.inkPrimary)
                    .tint(palette.accentStrong)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled(true)
                    if !modelQuery.isEmpty {
                        Button {
                            modelQuery = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.system(size: 14))
                                .foregroundStyle(palette.inkMuted)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .glassEffect(.regular, in: Capsule())
                .padding(.horizontal, 16)

                ScrollView {
                    LazyVStack(spacing: 8) {
                        Button {
                            store.selectActiveModel("")
                            showModelSheet = false
                        } label: {
                            modelSheetOptionRow(
                                title: defaultTitle,
                                subtitle: defaultSubtitle,
                                isSelected: isDefaultSelected
                            )
                        }
                        .buttonStyle(.plain)

                        if let desktop {
                            if store.desktopModelsLoading && desktopModels.isEmpty {
                                HStack(spacing: 8) {
                                    ProgressView().controlSize(.small)
                                    Text(L10n.tr(lang, zh: "正在加载客户端可用模型...", en: "Loading agent models..."))
                                        .font(.caption)
                                        .foregroundStyle(palette.inkMuted)
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 20)
                            } else if let err = store.desktopModelsError, !err.isEmpty, desktopModels.isEmpty {
                                VStack(spacing: 8) {
                                    Text(err)
                                        .font(.caption)
                                        .foregroundStyle(palette.danger)
                                        .multilineTextAlignment(.center)
                                    Button {
                                        store.loadDesktopModels(provider: desktop.provider, forceLive: true)
                                    } label: {
                                        Label(
                                            L10n.tr(lang, zh: "重试获取模型", en: "Retry loading"),
                                            systemImage: "arrow.clockwise"
                                        )
                                        .font(.caption.weight(.semibold))
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 6)
                                    }
                                    .buttonStyle(.glass)
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 16)
                            } else if filteredDesktopModels.isEmpty {
                                Text(
                                    desktopModels.isEmpty
                                        ? L10n.tr(lang, zh: "未检测到额外模型，将使用桌面端默认配置", en: "No additional models detected; agent default will be used")
                                        : L10n.tr(lang, zh: "没有匹配的模型", en: "No matching models")
                                )
                                .font(.caption)
                                .foregroundStyle(palette.inkMuted)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 20)
                            } else {
                                ForEach(filteredDesktopModels, id: \.id) { item in
                                    Button {
                                        store.selectActiveModel(item.id)
                                        showModelSheet = false
                                    } label: {
                                        modelSheetOptionRow(
                                            title: item.name.isEmpty ? item.id : item.name,
                                            subtitle: item.name == item.id || item.name.isEmpty ? nil : item.id,
                                            isSelected: store.activeDesktopSelectedModel == item.id
                                        )
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        } else {
                            if filteredRegularModels.isEmpty {
                                Text(L10n.tr(lang, zh: "没有匹配的模型", en: "No matching models"))
                                    .font(.caption)
                                    .foregroundStyle(palette.inkMuted)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 20)
                            } else {
                                ForEach(filteredRegularModels, id: \.id) { item in
                                    Button {
                                        store.selectActiveModel(item.id)
                                        showModelSheet = false
                                    } label: {
                                        modelSheetOptionRow(
                                            title: item.name,
                                            subtitle: item.name == item.id ? nil : item.id,
                                            isSelected: store.selectedModelId == item.id
                                        )
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 20)
                }
            }
            .padding(.top, 10)
            .navigationTitle(
                desktop.map {
                    L10n.tr(
                        lang,
                        zh: "\($0.providerDisplayName()) 模型",
                        en: "\($0.providerDisplayName()) Models"
                    )
                } ?? L10n.tr(lang, zh: "选择模型", en: "Choose Model")
            )
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let desktop {
                    ToolbarItem(placement: .topBarLeading) {
                        Button {
                            store.loadDesktopModels(provider: desktop.provider, forceLive: true)
                        } label: {
                            if store.desktopModelsLoading {
                                ProgressView().controlSize(.small)
                            } else {
                                Image(systemName: "arrow.clockwise")
                            }
                        }
                        .disabled(store.desktopModelsLoading)
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.tr(lang, zh: "完成", en: "Done")) {
                        showModelSheet = false
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private func modelSheetOptionRow(title: String, subtitle: String?, isSelected: Bool) -> some View {
        HStack(spacing: 10) {
            Image(systemName: isSelected ? "checkmark.circle.fill" : "cpu")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(isSelected ? palette.accentStrong : palette.inkMuted)
                .frame(width: 24)

            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.subheadline.weight(isSelected ? .semibold : .medium))
                    .foregroundStyle(palette.inkPrimary)
                    .lineLimit(1)
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.caption2)
                        .foregroundStyle(palette.inkMuted)
                        .lineLimit(1)
                }
            }

            Spacer(minLength: 6)

            if isSelected {
                Text(L10n.tr(lang, zh: "当前", en: "Active"))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(palette.accentStrong)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(palette.accent.opacity(0.14), in: Capsule())
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassEffect(
            isSelected ? .regular.tint(palette.accent.opacity(0.14)) : .regular,
            in: RoundedRectangle(cornerRadius: 14, style: .continuous)
        )
    }

    private func modelPickerButton(
        maxWidth: CGFloat?,
        font: Font,
        foreground: Color,
        showCpuIcon: Bool,
        horizontalPadding: CGFloat,
        verticalPadding: CGFloat
    ) -> some View {
        HStack(spacing: showCpuIcon ? 6 : 4) {
            if showCpuIcon {
                Image(systemName: "cpu")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.accentStrong)
            }
            Text(store.activeModelDisplayName)
                .font(font)
                .foregroundStyle(foreground)
                .lineLimit(1)
                .truncationMode(.tail)
                .contentTransition(.identity)
                .fixedSize(horizontal: false, vertical: true)
            Image(systemName: "chevron.down")
                .font(.system(size: showCpuIcon ? 10 : 9, weight: .semibold))
                .foregroundStyle(palette.inkMuted)
        }
        .frame(maxWidth: maxWidth, alignment: maxWidth == nil ? .center : .trailing)
        .padding(.horizontal, horizontalPadding)
        .padding(.vertical, verticalPadding)
        .transaction { $0.animation = nil }
        .animation(nil, value: store.activeModelDisplayName)
        .overlay {
            Button {
                store.prepareActiveModelPicker()
                modelQuery = ""
                showModelSheet = true
            } label: {
                Rectangle()
                    .fill(Color.clear)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(store.activeModelDisplayName)
        }
    }

    private var floatingLiquidComposer: some View {
        let trimmed = store.composerText.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasPayload = !trimmed.isEmpty || !store.pendingAttachments.isEmpty
        let canSend = store.activeDesktopSession != nil
            ? (hasPayload && store.activeDesktopCanSend)
            : hasPayload

        return ZStack(alignment: .bottomLeading) {
            if showPlusMenu {
                Color.black.opacity(0.001)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .contentShape(Rectangle())
                    .onTapGesture {
                        withAnimation(.spring(response: 0.25, dampingFraction: 0.85)) {
                            showPlusMenu = false
                        }
                    }
            }

            VStack(alignment: .leading, spacing: 8) {
                if let lost = store.lostDesktopDraftText, !lost.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            Image(systemName: "doc.text.fill")
                                .foregroundStyle(palette.warning)
                            Text(L10n.tr(lang, zh: "桌面原草稿没能自动放回，已为你保留原文：", en: "Could not restore the desktop draft; original text preserved:"))
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.inkPrimary)
                                .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                            Button {
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                store.lostDesktopDraftText = nil
                            } label: {
                                Image(systemName: "xmark")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(palette.inkSecondary)
                                    .frame(width: 28, height: 28)
                                    .background(palette.warning.opacity(0.14), in: Circle())
                                    .contentShape(Circle())
                            }
                            .buttonStyle(.plain)
                        }
                        Text(lost)
                            .font(.caption)
                            .foregroundStyle(palette.inkSecondary)
                            .lineLimit(4)
                            .textSelection(.enabled)
                        Button {
                            UIPasteboard.general.string = lost
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            store.showTransientStatusBanner(L10n.tr(lang, zh: "已复制原草稿内容", en: "Copied original draft"))
                        } label: {
                            Label(L10n.tr(lang, zh: "复制原草稿", en: "Copy draft"), systemImage: "doc.on.doc")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.accentStrong)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(palette.accent.opacity(0.14), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(12)
                    .background(palette.cardSurface.opacity(0.92), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.warning.opacity(0.45), lineWidth: 0.8))
                }

                if let conflict = store.desktopDraftConflict {
                    let draft = conflict.draft
                    let place = conflict.isSameSession
                        ? L10n.tr(lang, zh: "当前对话", en: "this conversation")
                        : (!draft.title.isEmpty
                            ? L10n.tr(lang, zh: "「\(draft.title)」对话", en: "\"\(draft.title)\"")
                            : L10n.tr(lang, zh: "输入框", en: "the composer"))
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "text.bubble.fill")
                                .font(.caption)
                                .foregroundStyle(palette.warning)
                                .padding(.top, 2)
                            Text(
                                L10n.tr(
                                    lang,
                                    zh: "你这条还没发送。\(conflict.appDisplayName) 的\(place)里有未发出的内容：",
                                    en: "Not sent yet. \(conflict.appDisplayName) still holds unsent text in \(place):"
                                )
                            )
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.inkPrimary)
                            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                            Button {
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                store.dismissDesktopDraftConflict()
                            } label: {
                                Image(systemName: "xmark")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(palette.inkSecondary)
                                    .frame(width: 28, height: 28)
                                    .background(palette.warning.opacity(0.14), in: Circle())
                                    .contentShape(Circle())
                            }
                            .buttonStyle(.plain)
                        }

                        if !draft.text.isEmpty {
                            HStack(alignment: .top, spacing: 6) {
                                Text(draft.text)
                                    .font(.caption)
                                    .foregroundStyle(palette.inkSecondary)
                                    .lineLimit(3)
                                    .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                                    .textSelection(.enabled)
                                Button {
                                    UIPasteboard.general.string = draft.text
                                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                    store.showTransientStatusBanner(L10n.tr(lang, zh: "已复制桌面草稿", en: "Copied desktop draft"))
                                } label: {
                                    Image(systemName: "doc.on.doc")
                                        .font(.caption2)
                                        .foregroundStyle(palette.inkMuted)
                                        .frame(width: 26, height: 26)
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(palette.chipSurface.opacity(0.7), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }

                        if !draft.readonly || draft.movable {
                            VStack(spacing: 6) {
                                if !draft.readonly {
                                    Button {
                                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                        store.resolveDesktopDraftConflict(action: "send")
                                    } label: {
                                        Text(
                                            conflict.isSameSession
                                                ? L10n.tr(lang, zh: "先发送它，我这条排队", en: "Send it first, queue mine")
                                                : L10n.tr(lang, zh: "先发送它，再发我这条", en: "Send it first, then mine")
                                        )
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.white)
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 8)
                                        .background(palette.accentStrong, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                    }
                                    .buttonStyle(.plain)
                                }
                                if draft.movable {
                                    HStack(spacing: 6) {
                                        Button {
                                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                            store.resolveDesktopDraftConflict(action: "aside")
                                        } label: {
                                            Text(L10n.tr(lang, zh: "先发我这条，它放回去", en: "Send mine, keep it"))
                                                .font(.caption.weight(.semibold))
                                                .foregroundStyle(palette.inkPrimary)
                                                .frame(maxWidth: .infinity)
                                                .padding(.vertical, 8)
                                                .background(palette.chipSurface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                        }
                                        .buttonStyle(.plain)

                                        Button {
                                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                            confirmClearDesktopDraft = true
                                        } label: {
                                            Text(L10n.tr(lang, zh: "清空它，发我这条", en: "Clear & send mine"))
                                                .font(.caption.weight(.semibold))
                                                .foregroundStyle(palette.danger)
                                                .frame(maxWidth: .infinity)
                                                .padding(.vertical, 8)
                                                .background(palette.danger.opacity(0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                        } else {
                            Text(L10n.tr(lang, zh: "请先在桌面上处理这段内容。", en: "Please handle it on the desktop first."))
                                .font(.caption2)
                                .foregroundStyle(palette.inkMuted)
                        }
                    }
                    .padding(12)
                    .background(palette.cardSurface.opacity(0.94), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.warning.opacity(0.45), lineWidth: 0.8))
                }

                if let error = store.chatErrorBanner ?? speechManager.errorMessage {
                    HStack(alignment: .center, spacing: 8) {
                        Image(systemName: "exclamationmark.circle.fill")
                            .foregroundStyle(palette.danger)
                        Text(DragonClawHelpers.shared.readableProviderFailure(text: error, language: lang))
                            .font(.caption)
                            .foregroundStyle(palette.danger)
                            .lineLimit(4)
                            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                        Button {
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            withAnimation(.easeOut(duration: 0.16)) {
                                store.chatErrorBanner = nil
                                speechManager.errorMessage = nil
                            }
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 11.5, weight: .bold))
                                .foregroundStyle(palette.inkSecondary)
                                .frame(width: 36, height: 36)
                                .background(palette.danger.opacity(0.10), in: Circle())
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(L10n.tr(lang, zh: "关闭错误提示", en: "Dismiss error"))
                    }
                    .padding(.leading, 12)
                    .padding(.trailing, 6)
                    .padding(.vertical, 8)
                    .background(
                        Color.black.opacity(0.001),
                        in: RoundedRectangle(cornerRadius: 16, style: .continuous)
                    )
                    .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .glassEffect(
                        .regular.tint(palette.danger.opacity(0.12)).interactive(),
                        in: RoundedRectangle(cornerRadius: 16, style: .continuous)
                    )
                }

                if let desktop = store.activeDesktopSession {
                    HStack(spacing: 8) {
                        Text(desktop.providerDisplayName())
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(palette.accentStrong)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(palette.accent.opacity(0.14), in: Capsule())
                        Text(desktop.displayTitle(language: lang))
                            .font(.caption.weight(.medium))
                            .foregroundStyle(palette.inkPrimary)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        if store.activeDesktopBusy {
                            ProgressView().controlSize(.mini)
                            Text(L10n.tr(lang, zh: "运行中", en: "Running"))
                                .font(.caption2)
                                .foregroundStyle(palette.accentStrong)
                        } else if !store.activeDesktopCanSend {
                            Text(L10n.tr(lang, zh: "只读", en: "Read-only"))
                                .font(.caption2)
                                .foregroundStyle(palette.inkMuted)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .glassEffect(.regular, in: Capsule())
                }

                if let status = store.chatStatusBanner {
                    let isPendingStatus = status.hasSuffix("...") || status.hasSuffix("…")
                    HStack(spacing: 8) {
                        if isPendingStatus {
                            ProgressView().controlSize(.mini)
                        } else {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.caption)
                                .foregroundStyle(palette.accentStrong)
                        }
                        Text(status)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(palette.accentStrong)
                            .lineLimit(2)
                            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                        Button {
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            withAnimation(.easeOut(duration: 0.16)) {
                                store.chatStatusBanner = nil
                            }
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(palette.inkSecondary)
                                .frame(width: 32, height: 32)
                                .background(palette.accent.opacity(0.10), in: Circle())
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(L10n.tr(lang, zh: "关闭状态提示", en: "Dismiss status"))
                    }
                    .padding(.leading, 12)
                    .padding(.trailing, 6)
                    .padding(.vertical, 6)
                    .background(Color.black.opacity(0.001), in: Capsule())
                    .contentShape(Capsule())
                    .glassEffect(.regular.tint(palette.accent.opacity(0.12)).interactive(), in: Capsule())
                }

                if store.activeDesktopSession != nil &&
                    ((store.activeDesktopBusy && store.activeDesktopCanSteer) || !store.desktopQueue.isEmpty) {
                    VStack(alignment: .leading, spacing: 6) {
                        if store.activeDesktopBusy && store.activeDesktopCanSteer {
                            HStack(spacing: 6) {
                                Text(L10n.tr(lang, zh: "运行中追加策略", en: "Busy follow-up mode"))
                                    .font(.caption2.weight(.medium))
                                    .foregroundStyle(palette.inkSecondary)
                                Spacer()
                                ForEach(
                                    [
                                        ("queue", L10n.tr(lang, zh: "排队", en: "Queue")),
                                        ("steer", L10n.tr(lang, zh: "插队", en: "Steer"))
                                    ],
                                    id: \.0
                                ) { modeKey, label in
                                    let active = store.desktopBusyMode == modeKey
                                    Button {
                                        store.desktopBusyMode = modeKey
                                    } label: {
                                        Text(label)
                                            .font(.caption2.weight(active ? .bold : .medium))
                                            .foregroundStyle(active ? palette.accentStrong : palette.inkMuted)
                                            .padding(.horizontal, 9)
                                            .padding(.vertical, 3.5)
                                            .background(
                                                active ? palette.accent.opacity(0.16) : Color.clear,
                                                in: Capsule()
                                            )
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(.horizontal, 4)
                        }

                        ForEach(store.desktopQueue, id: \.requestId) { qItem in
                            let badgeText: String = switch qItem.status {
                            case "sending": L10n.tr(lang, zh: "发送中", en: "Sending")
                            case "failed": L10n.tr(lang, zh: "失败", en: "Failed")
                            default: L10n.tr(lang, zh: "排队中", en: "Queued")
                            }
                            let badgeColor: Color = switch qItem.status {
                            case "failed": palette.danger
                            default: palette.accentStrong
                            }

                            HStack(spacing: 8) {
                                Text(badgeText)
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(badgeColor)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2.5)
                                    .background(badgeColor.opacity(0.14), in: Capsule())

                                VStack(alignment: .leading, spacing: 1) {
                                    Text(qItem.text)
                                        .font(.caption.weight(.medium))
                                        .foregroundStyle(palette.inkPrimary)
                                        .lineLimit(1)
                                    if !qItem.error.isEmpty {
                                        Text(qItem.error)
                                            .font(.caption2)
                                            .foregroundStyle(palette.danger)
                                            .lineLimit(1)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)

                                Button {
                                    store.cancelQueuedDesktopPrompt(qItem.requestId)
                                } label: {
                                    Image(systemName: "xmark")
                                        .font(.system(size: 11, weight: .bold))
                                        .foregroundStyle(palette.inkMuted)
                                        .frame(width: 24, height: 24)
                                        .contentShape(Circle())
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .glassEffect(.regular.tint(palette.accent.opacity(0.08)), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        }
                    }
                } else if store.activeDesktopSession == nil && !store.regularQueue.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            Image(systemName: "text.line.first.and.arrowtriangle.forward")
                                .font(.caption2)
                                .foregroundStyle(palette.accentStrong)
                            Text(
                                L10n.tr(
                                    lang,
                                    zh: "消息队列 (\(store.regularQueue.count)) · 当前回复完成后自动发送",
                                    en: "Queued (\(store.regularQueue.count)) · Auto-sends next"
                                )
                            )
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(palette.inkSecondary)
                            Spacer()
                            if !store.isStreaming {
                                Button {
                                    store.flushRegularQueueIfIdle()
                                } label: {
                                    Text(L10n.tr(lang, zh: "立即发送", en: "Send now"))
                                        .font(.caption2.weight(.bold))
                                        .foregroundStyle(palette.accentStrong)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 4)

                        ForEach(Array(store.regularQueue.enumerated()), id: \.element.id) { idx, qItem in
                            HStack(spacing: 8) {
                                Text("#\(idx + 1)")
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(palette.accentStrong)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2.5)
                                    .background(palette.accent.opacity(0.14), in: Capsule())

                                Text(qItem.displayText)
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(palette.inkPrimary)
                                    .lineLimit(1)
                                    .frame(maxWidth: .infinity, alignment: .leading)

                                Button {
                                    store.cancelQueuedRegularPrompt(qItem.id)
                                } label: {
                                    Image(systemName: "xmark")
                                        .font(.system(size: 11, weight: .bold))
                                        .foregroundStyle(palette.inkMuted)
                                        .frame(width: 24, height: 24)
                                        .contentShape(Circle())
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .glassEffect(.regular.tint(palette.accent.opacity(0.08)), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        }
                    }
                }

                if !store.pendingAttachments.isEmpty || store.isUploadingFiles {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            if store.isUploadingFiles {
                                HStack(spacing: 6) {
                                    ProgressView().controlSize(.mini)
                                    Text(L10n.tr(lang, zh: "上传中...", en: "Uploading..."))
                                        .font(.caption2)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .glassEffect(.regular, in: Capsule())
                            }
                            ForEach(store.pendingAttachments, id: \.path) { file in
                                HStack(spacing: 6) {
                                    Image(systemName: "paperclip")
                                        .font(.caption2)
                                    Text(file.name)
                                        .font(.caption2.weight(.medium))
                                        .lineLimit(1)
                                    Button {
                                        store.removePendingAttachment(file)
                                    } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .font(.caption)
                                            .foregroundStyle(palette.inkMuted)
                                    }
                                    .buttonStyle(.plain)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .glassEffect(.regular, in: Capsule())
                            }
                        }
                        .padding(.horizontal, 4)
                    }
                    .dragonClawExcludeHorizontalSwipe()
                }

                if speechManager.isRecording {
                    inlineVoiceWaveformBar
                        .transition(.opacity.combined(with: .scale(scale: 0.96)))
                } else {
                    minimalistInputCard(trimmed: trimmed, canSend: canSend)
                        .transition(.opacity.combined(with: .scale(scale: 0.98)))
                }
            }

            if showPlusMenu {
                plusPopoverMenu
                    .padding(.bottom, 104)
                    .transition(.scale(scale: 0.88, anchor: .bottomLeading).combined(with: .opacity))
                    .zIndex(20)
            }
        }
    }

    private func minimalistInputCard(trimmed: String, canSend: Bool) -> some View {
        VStack(spacing: 10) {
            HStack(alignment: .bottom, spacing: 6) {
                TextField(
                    L10n.tr(lang, zh: "与 \(store.displayPlatformName) 协作", en: "Collaborate with \(store.displayPlatformName)"),
                    text: $store.composerText,
                    axis: .vertical
                )
                .lineLimit(1...5)
                .font(.system(size: 14))
                .foregroundStyle(palette.inkPrimary)
                .tint(palette.accentStrong)
                .padding(.horizontal, 4)
                .padding(.top, 2)

                if !trimmed.isEmpty {
                    Button {
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                        store.enhanceDraftPrompt()
                    } label: {
                        Group {
                            if store.isEnhancingPrompt {
                                ProgressView().controlSize(.mini)
                            } else {
                                Image(systemName: "wand.and.stars")
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .foregroundStyle(palette.accentStrong)
                            }
                        }
                        .frame(width: 34, height: 34)
                        .background(palette.accent.opacity(0.12), in: Circle())
                        .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .disabled(store.isEnhancingPrompt)
                    .accessibilityLabel(L10n.tr(lang, zh: "优化提示词", en: "Enhance prompt"))
                }
            }

            HStack(spacing: 8) {
                Button {
                    withAnimation(.spring(response: 0.24, dampingFraction: 0.84)) {
                        showPlusMenu.toggle()
                    }
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.inkPrimary)
                        .rotationEffect(.degrees(showPlusMenu ? 45 : 0))
                        .frame(width: 34, height: 34)
                        .background(palette.chipSurface.opacity(0.65), in: Circle())
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(L10n.tr(lang, zh: "更多操作", en: "More actions"))

                Spacer(minLength: 4)

                modelPickerButton(
                    maxWidth: 138,
                    font: .system(size: 12, weight: .medium),
                    foreground: palette.inkSecondary,
                    showCpuIcon: false,
                    horizontalPadding: 8,
                    verticalPadding: 6
                )

                Button {
                    showPlusMenu = false
                    speechManager.startRecording(language: lang)
                } label: {
                    Image(systemName: "mic")
                        .font(.system(size: 15.5, weight: .medium))
                        .foregroundStyle(palette.inkPrimary)
                        .frame(width: 34, height: 34)
                        .background(palette.chipSurface.opacity(0.45), in: Circle())
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(L10n.tr(lang, zh: "语音转文字", en: "Speech to text"))

                if store.isStreaming || canSend {
                    HStack(spacing: 6) {
                        if store.isStreaming {
                            Button {
                                store.stopStreaming()
                            } label: {
                                Image(systemName: "stop.fill")
                                    .font(.system(size: 13, weight: .bold))
                                    .foregroundStyle(.white)
                                    .frame(width: canSend ? 34 : 38, height: 32)
                                    .background(palette.danger, in: Capsule())
                                    .contentShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                        if canSend {
                            Button {
                                showPlusMenu = false
                                store.sendPrompt()
                            } label: {
                                Image(systemName: "arrow.up")
                                    .font(.system(size: 14, weight: .bold))
                                    .foregroundStyle(.white)
                                    .frame(width: store.isStreaming ? 34 : 38, height: 32)
                                    .background(palette.accentStrong, in: Capsule())
                                    .contentShape(Capsule())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(
                                (store.isStreaming || store.activeDesktopBusy)
                                    ? L10n.tr(lang, zh: "加入消息队列", en: "Queue message")
                                    : L10n.tr(lang, zh: "发送", en: "Send")
                            )
                        }
                    }
                } else {
                    Button {
                        showPlusMenu = false
                        if speechManager.isRecording {
                            speechManager.cancelRecording()
                        }
                        voiceChat.startSession(store: store)
                    } label: {
                        Image(systemName: "waveform")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 42, height: 34)
                            .background(palette.accentStrong, in: Capsule())
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(L10n.tr(lang, zh: "AI 语音对话", en: "AI Voice Conversation"))
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background {
            // Absorb stray taps inside the floating composer so they never pass through to home suggestions or message list.
            Color.black.opacity(0.001)
                .contentShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                .onTapGesture {
                    if showPlusMenu {
                        withAnimation(.spring(response: 0.22, dampingFraction: 0.86)) {
                            showPlusMenu = false
                        }
                    }
                }
        }
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    private var inlineVoiceWaveformBar: some View {
        HStack(spacing: 10) {
            Button {
                speechManager.cancelRecording()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(palette.inkPrimary)
                    .frame(width: 34, height: 34)
                    .background(palette.chipSurface, in: Circle())
            }
            .buttonStyle(.plain)

            HStack(alignment: .center, spacing: 3) {
                ForEach(Array(speechManager.waveformSamples.enumerated()), id: \.offset) { idx, level in
                    Capsule()
                        .fill(idx >= speechManager.waveformSamples.count - 8 ? palette.inkPrimary : palette.inkMuted.opacity(0.62))
                        .frame(width: 2.5, height: max(3, level * 22))
                }
            }
            .frame(maxWidth: .infinity, minHeight: 26, maxHeight: 26)
            .animation(.easeOut(duration: 0.08), value: speechManager.waveformSamples)

            Text(formatSeconds(speechManager.elapsedSeconds))
                .font(.system(size: 11, weight: .medium).monospacedDigit())
                .foregroundStyle(palette.inkMuted)

            Button {
                if let data = speechManager.finishAndReadAudioData() {
                    store.transcribeVoiceAudio(data, sendImmediately: false)
                }
            } label: {
                Image(systemName: "checkmark")
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(palette.inkPrimary)
                    .frame(width: 34, height: 34)
                    .background(palette.chipSurface, in: Circle())
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L10n.tr(lang, zh: "转入输入框", en: "Transcribe to draft"))

            Button {
                if let data = speechManager.finishAndReadAudioData() {
                    store.transcribeVoiceAudio(data, sendImmediately: true)
                }
            } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 36, height: 34)
                    .background(palette.accentStrong, in: Circle())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .glassEffect(.regular, in: Capsule())
        .overlay(
            Capsule().stroke(palette.accentStrong.opacity(0.35), lineWidth: 0.8)
        )
    }

    private var plusPopoverMenu: some View {
        VStack(alignment: .leading, spacing: 4) {
            plusMenuItem(
                icon: "camera",
                title: L10n.tr(lang, zh: "相机", en: "Camera")
            ) {
                showPlusMenu = false
                if UIImagePickerController.isSourceTypeAvailable(.camera) {
                    showCameraPicker = true
                } else {
                    store.chatErrorBanner = L10n.tr(lang, zh: "当前设备无可用相机", en: "Camera unavailable on this device")
                }
            }
            plusMenuItem(
                icon: "photo.on.rectangle",
                title: L10n.tr(lang, zh: "照片", en: "Photos")
            ) {
                showPlusMenu = false
                showPhotoPicker = true
            }
            plusMenuItem(
                icon: "paperclip",
                title: L10n.tr(lang, zh: "文件", en: "Files")
            ) {
                showPlusMenu = false
                showFileImporter = true
            }
            plusMenuItem(
                icon: "at",
                title: L10n.tr(lang, zh: "技能", en: "Skills")
            ) {
                showPlusMenu = false
                store.loadSkills()
                showSkillsSheet = true
            }
            if store.currentSessionId != nil && !store.messages.isEmpty {
                Divider().overlay(palette.hairLine).padding(.horizontal, 10)
                plusMenuItem(
                    icon: "arrow.triangle.2.circlepath",
                    title: L10n.tr(lang, zh: "压缩上下文", en: "Compact")
                ) {
                    showPlusMenu = false
                    store.compactCurrentSession()
                }
            }
        }
        .padding(.vertical, 8)
        .padding(.horizontal, 6)
        .frame(width: 192)
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: Color.black.opacity(palette.isDark ? 0.42 : 0.14), radius: 20, x: 0, y: 10)
    }

    private func plusMenuItem(icon: String, title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(palette.inkPrimary)
                    .frame(width: 34, height: 34)
                    .background(palette.chipSurface, in: Circle())
                Text(title)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(palette.inkPrimary)
                Spacer()
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var skillsPickerSheet: some View {
        let filtered = store.skills.filter { skill in
            let q = skillQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if q.isEmpty { return true }
            return skill.localizedName(language: lang).lowercased().contains(q)
                || skill.localizedDescription(language: lang).lowercased().contains(q)
                || skill.id.lowercased().contains(q)
        }
        return NavigationStack {
            VStack(spacing: 10) {
                TextField(L10n.tr(lang, zh: "搜索平台技能...", en: "Search skills..."), text: $skillQuery)
                    .font(.system(size: 13.5))
                    .foregroundStyle(palette.inkPrimary)
                    .tint(palette.accentStrong)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .padding(.horizontal, 16)
                    .padding(.top, 8)

                if filtered.isEmpty {
                    Text(L10n.tr(lang, zh: "暂无匹配技能", en: "No matching skills"))
                        .font(.system(size: 13))
                        .foregroundStyle(palette.inkMuted)
                        .padding(.top, 36)
                    Spacer()
                } else {
                    List(filtered, id: \.id) { skill in
                        Button {
                            store.applySkill(skill)
                            showSkillsSheet = false
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack {
                                    Text("@\(skill.localizedName(language: lang))")
                                        .font(.system(size: 14, weight: .semibold))
                                        .foregroundStyle(palette.inkPrimary)
                                    Spacer()
                                    if skill.builtIn {
                                        Text(L10n.tr(lang, zh: "内置", en: "Built-in"))
                                            .font(.caption2.weight(.semibold))
                                            .foregroundStyle(palette.accentStrong)
                                            .padding(.horizontal, 7)
                                            .padding(.vertical, 2)
                                            .background(palette.accent.opacity(0.12), in: Capsule())
                                    }
                                }
                                let desc = skill.localizedDescription(language: lang)
                                if !desc.isEmpty {
                                    Text(desc)
                                        .font(.system(size: 12))
                                        .foregroundStyle(palette.inkSecondary)
                                        .lineLimit(2)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                    }
                    .listStyle(.plain)
                }
            }
            .navigationTitle(L10n.tr(lang, zh: "技能与能力", en: "Skills"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(L10n.tr(lang, zh: "关闭", en: "Done")) {
                        showSkillsSheet = false
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func anchorToBottomOnOpen(proxy: ScrollViewProxy, generation: Int) {
        lastAnchoredSessionGen = generation
        initialOpenSettled = false
        userInteractedSinceOpen = false
        isNearBottom = true

        let jumpIfStillOpening = {
            guard lastAnchoredSessionGen == generation,
                  !userInteractedSinceOpen,
                  anchorBeforePrependId == nil,
                  !store.messages.isEmpty else { return }
            proxy.scrollTo("__chat_bottom_anchor__", anchor: .bottom)
        }

        // Re-anchor across initial layout frames while markdown/images settle.
        jumpIfStillOpening()
        DispatchQueue.main.async {
            jumpIfStillOpening()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) {
            jumpIfStillOpening()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.22) {
            jumpIfStillOpening()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
            if lastAnchoredSessionGen == generation {
                initialOpenSettled = true
            }
        }
    }

    private func formatSeconds(_ totalSeconds: Int) -> String {
        let mins = totalSeconds / 60
        let secs = totalSeconds % 60
        return String(format: "%d:%02d", mins, secs)
    }
}

private struct CameraCapturePicker: UIViewControllerRepresentable {
    var onCaptured: (Data) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        let parent: CameraCapturePicker
        init(parent: CameraCapturePicker) { self.parent = parent }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage,
               let data = image.jpegData(compressionQuality: 0.85) {
                parent.onCaptured(data)
            }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            parent.dismiss()
        }
    }
}

private struct AssistantThinkingBubbleRow: View {
    let senderLabel: String
    let palette: DragonClawPalette
    let language: String

    @State private var pulsePhase: CGFloat = 0

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image("DragonClawAvatar")
                .resizable()
                .scaledToFill()
                .frame(width: 32, height: 32)
                .clipShape(Circle())
                .overlay(
                    Circle()
                        .strokeBorder(
                            palette.accent.opacity(0.35 + 0.35 * sin(Double(pulsePhase) * Double.pi)),
                            lineWidth: 1.5
                        )
                )

            VStack(alignment: .leading, spacing: 6) {
                Text(senderLabel)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.inkSecondary)

                HStack(spacing: 8) {
                    HStack(spacing: 4) {
                        ForEach(0..<3) { i in
                            Circle()
                                .fill(palette.accentStrong)
                                .frame(width: 6, height: 6)
                                .scaleEffect(0.72 + 0.38 * sin(Double(pulsePhase) * Double.pi * 2.0 - Double(i) * 0.75))
                                .opacity(0.40 + 0.60 * sin(Double(pulsePhase) * Double.pi * 2.0 - Double(i) * 0.75))
                        }
                    }

                    Text(L10n.tr(language, zh: "正在思考中...", en: "Thinking..."))
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(palette.inkPrimary)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .strokeBorder(
                            LinearGradient(
                                colors: [
                                    palette.accent.opacity(0.40),
                                    palette.accentStrong.opacity(0.12),
                                    Color.clear
                                ],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ),
                            lineWidth: 1
                        )
                )
            }

            Spacer(minLength: 48)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 4)
        .onAppear {
            withAnimation(.easeInOut(duration: 1.2).repeatForever(autoreverses: true)) {
                pulsePhase = 1.0
            }
        }
    }
}

private struct ChatSpeakerTagTarget: Identifiable {
    let recordingId: String
    let line: RecordingTranscriptLine
    var id: String { "\(recordingId):\(line.index):\(line.speaker)" }
}

private struct ChatBubbleRow: View {
    let message: ChatMessage
    let renderToken: String
    let token: String
    let baseUrl: String
    var recordingId: String? = nil
    var clipAudio: SettingsAudioPlayer? = nil
    var senderLabel: String? = nil
    var suppressActionFooter: Bool = false
    var showTurnWorkingIndicator: Bool = false
    var vote: String = ""
    var isForking: Bool = false
    var isSpeaking: Bool = false
    var isLoadingSpeech: Bool = false
    @Binding var isThinkingExpanded: Bool
    @Binding var isUserExpanded: Bool
    let palette: DragonClawPalette
    let language: String
    let onRetry: () -> Void
    var onResend: (() -> Void)? = nil
    var onFork: (() -> Void)? = nil
    var onVote: ((String) -> Void)? = nil
    var onToggleSpeak: (() -> Void)? = nil
    var onTapRecordingSpeaker: ((String, RecordingTranscriptLine) -> Void)? = nil
    var onRecordingClipError: ((String) -> Void)? = nil
    let onResolveApproval: (PendingApproval, String, String?) -> Void
    let onOpenLightbox: ([LightboxImageItem], Int) -> Void

    @State private var copied = false

    private var isActivelyThinking: Bool {
        guard message.isStreaming || showTurnWorkingIndicator else { return false }
        let status = (message.statusText ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if status == "深度思考中..." || status == "Reasoning..." {
            return true
        }
        return !message.thinking.isEmpty && message.content.isEmpty && message.toolCalls.allSatisfy { $0.isFinished }
    }

    private var media: ChatMediaPresentation {
        DragonClawHelpers.shared.presentAssistantMedia(message: message, baseUrl: baseUrl, language: language)
    }

    private func inlineMarkdownImages(in text: String) -> [LightboxImageItem] {
        MarkdownParser.shared.parse(raw: text).compactMap { block in
            guard block.kind == .image else { return nil }
            let rawSrc = block.imageUrl
            guard !rawSrc.isEmpty else { return nil }
            let resolved = DragonClawHelpers.shared.resolveImageSourceUrl(baseUrl: baseUrl, rawSrc: rawSrc)
            let finalUrl = resolved.isEmpty ? rawSrc : resolved
            let title = block.imageAlt.isEmpty
                ? DragonClawHelpers.shared.basename(pathOrUrl: rawSrc)
                : block.imageAlt
            return LightboxImageItem(urlString: finalUrl, title: title)
        }
    }

    private func trailingAttachments(_ attachments: [ChatAttachment], inlineImages: [LightboxImageItem]) -> [ChatAttachment] {
        let inlineUrls = Set(inlineImages.map { $0.urlString.lowercased() })
        return attachments.filter { att in
            guard att.isImage else { return true }
            let resolved = !att.url.isEmpty
                ? att.url
                : DragonClawHelpers.shared.resolveImageSourceUrl(baseUrl: baseUrl, rawSrc: att.path)
            return resolved.isEmpty || !inlineUrls.contains(resolved.lowercased())
        }
    }

    private func lightboxItems(attachments: [ChatAttachment], inlineImages: [LightboxImageItem]) -> [LightboxImageItem] {
        var combined: [LightboxImageItem] = []
        var seen = Set<String>()
        for att in attachments where att.isImage {
            let resolved = !att.url.isEmpty
                ? att.url
                : DragonClawHelpers.shared.resolveImageSourceUrl(baseUrl: baseUrl, rawSrc: att.path)
            let url = resolved.isEmpty ? att.path : resolved
            if !url.isEmpty && seen.insert(url.lowercased()).inserted {
                combined.append(LightboxImageItem(urlString: url, title: att.displayName))
            }
        }
        for item in inlineImages {
            if seen.insert(item.urlString.lowercased()).inserted {
                combined.append(item)
            }
        }
        return combined
    }

    var body: some View {
        if message.isUser {
            HStack {
                Spacer(minLength: 48)
                VStack(alignment: .trailing, spacing: 8) {
                    if !message.attachments.isEmpty {
                        ChatAttachmentGalleryView(
                            attachments: message.attachments,
                            token: token,
                            baseUrl: baseUrl,
                            palette: palette,
                            language: language,
                            onOpenLightbox: onOpenLightbox
                        )
                    }

                    if !message.content.isEmpty {
                        CollapsibleUserTextBubble(
                            text: message.content,
                            language: language,
                            palette: palette,
                            isExpanded: $isUserExpanded
                        )
                    }

                    HStack(spacing: 4) {
                        if let raw = message.createdAt, !raw.isEmpty {
                            RelativeMessageTimeText(rawTimestamp: raw, language: language, color: palette.inkMuted)
                                .padding(.trailing, 2)
                        }
                        if !message.content.isEmpty {
                            Button {
                                UIPasteboard.general.string = message.content
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                copied = true
                                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                                    copied = false
                                }
                            } label: {
                                Image(systemName: copied ? "checkmark" : "doc.on.doc")
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundStyle(copied ? palette.accentStrong : palette.inkMuted)
                                    .frame(width: 26, height: 26)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(copied ? L10n.tr(language, zh: "已复制", en: "Copied") : L10n.tr(language, zh: "复制", en: "Copy"))
                        }
                        if let onResend, !message.historyContent.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            Button {
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                onResend()
                            } label: {
                                Image(systemName: "arrow.clockwise")
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundStyle(palette.inkMuted)
                                    .frame(width: 26, height: 26)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(L10n.tr(language, zh: "重新发送", en: "Send again"))
                        }
                    }
                    .padding(.trailing, 2)
                }
            }
        } else {
            let media = self.media
            let inlineImages = inlineMarkdownImages(in: media.text)
            let trailingAttachments = trailingAttachments(media.attachments, inlineImages: inlineImages)
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Image("DragonClawAvatar")
                        .resizable()
                        .scaledToFill()
                        .frame(width: 26, height: 26)
                        .clipShape(Circle())
                    Text(senderLabel.flatMap { $0.isEmpty ? nil : $0 } ?? "Dragon Claw")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(palette.inkPrimary)

                    if let status = message.statusText, !status.isEmpty {
                        HStack(spacing: 5) {
                            if status == "深度思考中..." || status == "Reasoning..." {
                                SilkyThinkingWave(palette: palette, barCount: 3, maxBarHeight: 9)
                            } else {
                                ProgressView().controlSize(.mini)
                            }
                            Text(status)
                                .font(.caption2.weight(.medium))
                                .foregroundStyle(palette.accentStrong)
                        }
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .glassEffect(.regular.tint(palette.accent.opacity(0.10)), in: Capsule())
                    } else if message.isStreaming || showTurnWorkingIndicator {
                        ProgressView().controlSize(.mini)
                    }
                    Spacer()
                }

                if !message.thinking.isEmpty {
                    ThinkingProcessCard(
                        thinking: message.thinking,
                        isActivelyThinking: isActivelyThinking,
                        isExpanded: $isThinkingExpanded,
                        palette: palette,
                        language: language
                    )
                }

                if !message.toolCalls.isEmpty {
                    ToolCallsFoldView(
                        traces: message.toolCalls,
                        live: message.isStreaming || showTurnWorkingIndicator,
                        palette: palette,
                        language: language
                    )
                }

                if !message.approvals.isEmpty {
                    VStack(spacing: 8) {
                        ForEach(message.approvals, id: \.id) { approval in
                            ApprovalCardView(
                                approval: approval,
                                palette: palette,
                                language: language,
                                onResolve: { decision, scope in
                                    onResolveApproval(approval, decision, scope)
                                }
                            )
                        }
                    }
                }

                if !media.previews.isEmpty {
                    ChatAttachmentGalleryView(
                        attachments: media.previews,
                        token: token,
                        baseUrl: baseUrl,
                        palette: palette,
                        language: language,
                        onOpenLightbox: onOpenLightbox
                    )
                }

                if !media.text.isEmpty {
                    let parsedTranscript: ParsedRecordingReply? = {
                        guard let recordingId, !recordingId.isEmpty, !message.isStreaming else { return nil }
                        return DragonClawHelpers.shared.parseRecordingTranscript(markdown: media.text)
                    }()
                    VStack(alignment: .leading, spacing: 12) {
                        if let parsed = parsedTranscript, let recId = recordingId {
                            if !parsed.headerMarkdown.isEmpty {
                                MarkdownMessageView(
                                    text: parsed.headerMarkdown,
                                    palette: palette,
                                    token: token,
                                    baseUrl: baseUrl,
                                    onTapImage: { src, alt in
                                        let items = lightboxItems(attachments: media.previews + media.attachments, inlineImages: inlineImages)
                                        if let idx = items.firstIndex(where: { $0.urlString.caseInsensitiveCompare(src) == .orderedSame }) {
                                            onOpenLightbox(items, idx)
                                        } else {
                                            let title = alt.isEmpty ? DragonClawHelpers.shared.basename(pathOrUrl: src) : alt
                                            onOpenLightbox([LightboxImageItem(urlString: src, title: title)], 0)
                                        }
                                    }
                                )
                            }
                            if !parsed.headerMarkdown.isEmpty {
                                Divider().overlay(palette.hairLine)
                            }
                            RecordingTranscriptSectionView(
                                recordingId: recId,
                                lines: parsed.lines,
                                token: token,
                                baseUrl: baseUrl,
                                clipAudio: clipAudio,
                                palette: palette,
                                language: language,
                                onTapSpeaker: { line in onTapRecordingSpeaker?(recId, line) },
                                onClipError: { err in onRecordingClipError?(err) }
                            )
                        } else {
                            MarkdownMessageView(
                                text: media.text,
                                palette: palette,
                                token: token,
                                baseUrl: baseUrl,
                                onTapImage: { src, alt in
                                    let items = lightboxItems(attachments: media.previews + media.attachments, inlineImages: inlineImages)
                                    if let idx = items.firstIndex(where: { $0.urlString.caseInsensitiveCompare(src) == .orderedSame }) {
                                        onOpenLightbox(items, idx)
                                    } else {
                                        let title = alt.isEmpty ? DragonClawHelpers.shared.basename(pathOrUrl: src) : alt
                                        onOpenLightbox([LightboxImageItem(urlString: src, title: title)], 0)
                                    }
                                }
                            )
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(
                        palette.cardSurface.opacity(palette.isDark ? 0.72 : 0.82),
                        in: RoundedRectangle(cornerRadius: 20, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 20, style: .continuous)
                            .strokeBorder(palette.hairLine, lineWidth: 0.5)
                    )
                }

                if !trailingAttachments.isEmpty {
                    ChatAttachmentGalleryView(
                        attachments: trailingAttachments,
                        token: token,
                        baseUrl: baseUrl,
                        palette: palette,
                        language: language,
                        onOpenLightbox: onOpenLightbox
                    )
                }

                if !message.isStreaming && !suppressActionFooter {
                    HStack(spacing: 4) {
                        Button {
                            UIPasteboard.general.string = message.content
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            copied = true
                            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                                copied = false
                            }
                        } label: {
                            Image(systemName: copied ? "checkmark" : "doc.on.doc")
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(copied ? palette.accentStrong : palette.inkMuted)
                                .frame(width: 28, height: 28)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(copied ? L10n.tr(language, zh: "已复制", en: "Copied") : L10n.tr(language, zh: "复制", en: "Copy"))

                        if let onToggleSpeak {
                            Button {
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                onToggleSpeak()
                            } label: {
                                Group {
                                    if isLoadingSpeech {
                                        ProgressView().controlSize(.mini)
                                    } else {
                                        Image(systemName: isSpeaking ? "stop.circle.fill" : "speaker.wave.2")
                                            .font(.system(size: 13, weight: .medium))
                                            .foregroundStyle(isSpeaking ? palette.accentStrong : palette.inkMuted)
                                    }
                                }
                                .frame(width: 28, height: 28)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(
                                isSpeaking
                                    ? L10n.tr(language, zh: "停止朗读", en: "Stop reading")
                                    : L10n.tr(language, zh: "朗读回复", en: "Read aloud")
                            )
                        }

                        if let onFork {
                            Button {
                                onFork()
                            } label: {
                                Group {
                                    if isForking {
                                        ProgressView().controlSize(.mini)
                                    } else {
                                        Image(systemName: "arrow.triangle.branch")
                                            .font(.system(size: 13, weight: .medium))
                                            .foregroundStyle(palette.inkMuted)
                                    }
                                }
                                .frame(width: 28, height: 28)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .disabled(isForking)
                            .accessibilityLabel(L10n.tr(language, zh: "从此处分支新对话", en: "Branch from here"))
                        }

                        if let onVote {
                            Button {
                                onVote("up")
                            } label: {
                                Image(systemName: vote == "up" ? "hand.thumbsup.fill" : "hand.thumbsup")
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(vote == "up" ? palette.accentStrong : palette.inkMuted)
                                    .frame(width: 28, height: 28)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(L10n.tr(language, zh: "有帮助", en: "Good response"))

                            Button {
                                onVote("down")
                            } label: {
                                Image(systemName: vote == "down" ? "hand.thumbsdown.fill" : "hand.thumbsdown")
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(vote == "down" ? palette.danger : palette.inkMuted)
                                    .frame(width: 28, height: 28)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(L10n.tr(language, zh: "待改进", en: "Bad response"))
                        }

                        if let raw = message.createdAt, !raw.isEmpty {
                            RelativeMessageTimeText(rawTimestamp: raw, language: language, color: palette.inkMuted)
                                .padding(.leading, 3)
                        }

                        Button {
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            onRetry()
                        } label: {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(palette.inkMuted)
                                .frame(width: 26, height: 26)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(L10n.tr(language, zh: "重试", en: "Retry"))

                        Spacer(minLength: 4)

                        if let model = message.modelName, !model.isEmpty {
                            Text(model)
                                .font(.caption2)
                                .foregroundStyle(palette.inkMuted)
                                .lineLimit(1)
                        }
                        if let out = message.outputTokens {
                            Text("\(out.intValue) tok")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(palette.inkMuted)
                                .lineLimit(1)
                        }
                    }
                    .padding(.leading, 2)
                }
            }
            .padding(.trailing, 4)
        }
    }
}

private struct SharedCommentDraft: Identifiable {
    let sessionId: String
    let anchor: String
    var id: String { anchor }
}

private struct SharedCommentComposer: View {
    let language: String
    let send: (String) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var bodyText = ""
    @State private var sending = false
    @State private var failed = false

    var body: some View {
        NavigationStack {
            Form {
                TextField(L10n.tr(language, zh: "写下评论", en: "Write a comment"), text: $bodyText, axis: .vertical)
                    .lineLimit(3...6)
                if failed {
                    Text(L10n.tr(language, zh: "评论发送失败，请重试", en: "Could not send the comment. Try again."))
                        .foregroundStyle(.red)
                }
            }
            .navigationTitle(L10n.tr(language, zh: "添加评论", en: "Add comment"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.tr(language, zh: "取消", en: "Cancel")) { dismiss() }
                        .disabled(sending)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.tr(language, zh: "发送", en: "Send")) {
                        sending = true
                        failed = false
                        Task {
                            defer { sending = false }
                            do {
                                try await send(bodyText.trimmingCharacters(in: .whitespacesAndNewlines))
                                dismiss()
                            } catch {
                                failed = true
                            }
                        }
                    }
                    .disabled(sending || bodyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || bodyText.utf16.count > 2000)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(sending)
    }
}

private struct CollapsibleUserTextBubble: View {
    let text: String
    let language: String
    let palette: DragonClawPalette
    @Binding var isExpanded: Bool

    @State private var collapsedHeight: CGFloat = 0
    @State private var overflowProbeHeight: CGFloat = 0

    private var foldLineCount: Int {
        Int(DragonClawHelpers.shared.USER_MESSAGE_FOLD_MAX_LINES)
    }

    private var isLongMessage: Bool {
        overflowProbeHeight > collapsedHeight + 1.5
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            SelectableTextView(
                text,
                size: 12.5,
                color: palette.inkPrimary,
                lineSpacing: 1.5,
                lineLimit: isExpanded ? 0 : foldLineCount,
                fillsWidth: false
            )
                .background {
                    // Compare 6-line vs 7-line wrapped heights at the exact bubble width without rendering full payload.
                    ZStack(alignment: .topLeading) {
                        Text(text)
                            .font(.system(size: 12.5))
                            .lineSpacing(1.5)
                            .lineLimit(foldLineCount)
                            .fixedSize(horizontal: false, vertical: true)
                            .hidden()
                            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { h in
                                if abs(collapsedHeight - h) > 0.5 { collapsedHeight = h }
                            }
                        Text(text)
                            .font(.system(size: 12.5))
                            .lineSpacing(1.5)
                            .lineLimit(foldLineCount + 1)
                            .fixedSize(horizontal: false, vertical: true)
                            .hidden()
                            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { h in
                                if abs(overflowProbeHeight - h) > 0.5 { overflowProbeHeight = h }
                            }
                    }
                    .allowsHitTesting(false)
                }
                .mask {
                    if isLongMessage && !isExpanded {
                        VStack(spacing: 0) {
                            Color.black
                            LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                                .frame(height: 18)
                        }
                    } else {
                        Color.black
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                // Flat fill, not glassEffect: one live glass layer per message makes long threads stutter.
                .background(
                    palette.accent.opacity(palette.isDark ? 0.24 : 0.14),
                    in: RoundedRectangle(cornerRadius: 20, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .strokeBorder(palette.hairLine, lineWidth: 0.5)
                )

            if isLongMessage {
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    withAnimation(.snappy(duration: 0.24)) {
                        isExpanded.toggle()
                    }
                } label: {
                    HStack(spacing: 3) {
                        Text(L10n.tr(language, zh: isExpanded ? "收起全文" : "展开全文", en: isExpanded ? "Show less" : "Show more"))
                            .font(.system(size: 11.5, weight: .medium))
                        Image(systemName: "chevron.down")
                            .font(.system(size: 9.5, weight: .semibold))
                            .rotationEffect(.degrees(isExpanded ? 180 : 0))
                    }
                    .foregroundStyle(palette.inkSecondary)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }
}

private struct ApprovalCardView: View {
    let approval: PendingApproval
    let palette: DragonClawPalette
    let language: String
    let onResolve: (String, String?) -> Void

    private var isNegativeOutcome: Bool {
        let decision = approval.chosenDecision ?? ""
        return decision == "deny" || decision == "timeout" || decision == "aborted" || decision == "abort"
    }

    private var headerAccent: Color {
        if !approval.isPending {
            return isNegativeOutcome ? palette.danger : palette.accentStrong
        }
        return approval.isDanger ? palette.danger : palette.warning
    }

    private var toolTitle: String {
        let localized = DragonClawHelpers.shared.toolDisplayName(toolName: approval.toolName, language: language)
        if !approval.title.isEmpty && approval.title != localized {
            return "\(localized) · \(approval.title)"
        }
        return localized
    }

    private var cardBackground: Color {
        if approval.isDanger && approval.isPending {
            return palette.danger.opacity(palette.isDark ? 0.14 : 0.08)
        }
        return palette.cardSurface.opacity(palette.isDark ? 0.84 : 0.92)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            headerSection
            impactSection
            commandSection
            fileSection
            channelSection
            fieldsSection
            diffSection
            dangerSection
            risksSection
            errorSection
            actionsSection
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(cardBackground, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(headerAccent.opacity(approval.isPending ? 0.45 : 0.18), lineWidth: approval.isPending ? 1 : 0.6)
        )
    }

    @ViewBuilder
    private var headerSection: some View {
        let iconName = approval.isDanger ? "exclamationmark.shield.fill" : (approval.isPending ? "hand.raised.fill" : "checkmark.shield.fill")
        HStack(alignment: .center, spacing: 8) {
            Image(systemName: iconName)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(headerAccent)

            VStack(alignment: .leading, spacing: 2) {
                Text(toolTitle)
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(palette.inkPrimary)
                if approval.isPending {
                    Text(approval.isDanger
                        ? L10n.tr(language, zh: "涉及敏感或高危边界，需要明确确认", en: "Sensitive or high-risk operation requires explicit confirmation")
                        : L10n.tr(language, zh: "等待你的授权后继续执行", en: "Waiting for your approval to proceed"))
                        .font(.system(size: 10.5))
                        .foregroundStyle(approval.isDanger ? palette.danger : palette.inkMuted)
                }
            }

            Spacer(minLength: 6)

            if approval.isPending {
                Text(approval.isDanger
                    ? L10n.tr(language, zh: "高危", en: "Danger")
                    : L10n.tr(language, zh: "待确认", en: "Pending"))
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(headerAccent)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(headerAccent.opacity(0.14), in: Capsule())
            } else {
                Text(DragonClawHelpers.shared.approvalStatusLabel(
                    decision: approval.chosenDecision,
                    scope: approval.chosenScope,
                    language: language
                ))
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(headerAccent)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(headerAccent.opacity(0.12), in: Capsule())
            }
        }
    }

    @ViewBuilder
    private var impactSection: some View {
        if !approval.impact.isEmpty {
            Text(approval.impact)
                .font(.system(size: 11.5))
                .foregroundStyle(palette.inkSecondary)
        }
    }

    @ViewBuilder
    private var commandSection: some View {
        if !approval.command.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                SelectableTextView(approval.command, size: 11.5, color: palette.inkPrimary, monospaced: true)
                if !approval.cwd.isEmpty {
                    Text("\(L10n.tr(language, zh: "目录", en: "cwd")): \(approval.cwd)")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(palette.inkMuted)
                        .lineLimit(2)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(palette.elevatedSurface.opacity(0.9), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
    }

    @ViewBuilder
    private var fileSection: some View {
        if !approval.filePath.isEmpty {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Image(systemName: "doc.text")
                        .font(.system(size: 10.5))
                        .foregroundStyle(palette.inkMuted)
                    Text(approval.filePath)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(palette.inkPrimary)
                        .lineLimit(2)
                    if approval.added > 0 || approval.removed > 0 {
                        Spacer(minLength: 4)
                        Text("+\(approval.added) -\(approval.removed)")
                            .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(palette.inkSecondary)
                    }
                }
                if !approval.renameTo.isEmpty {
                    Text("→ \(approval.renameTo)")
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(palette.accentStrong)
                }
                if approval.recursive {
                    Text(L10n.tr(language, zh: "包含子目录（递归）", en: "Recursive directory operation"))
                        .font(.system(size: 10))
                        .foregroundStyle(palette.danger)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(palette.elevatedSurface.opacity(0.82), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
    }

    @ViewBuilder
    private var channelSection: some View {
        if !approval.channel.isEmpty || !approval.targets.isEmpty || !approval.message.isEmpty {
            let route = [approval.channel, approval.targets].filter { !$0.isEmpty }.joined(separator: " → ")
            VStack(alignment: .leading, spacing: 3) {
                if !route.isEmpty {
                    Text(route)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.inkPrimary)
                }
                if !approval.message.isEmpty {
                    Text(approval.message)
                        .font(.system(size: 11))
                        .foregroundStyle(palette.inkSecondary)
                        .lineLimit(3)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(palette.elevatedSurface.opacity(0.82), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
    }

    @ViewBuilder
    private var fieldsSection: some View {
        if !approval.fields.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(0..<approval.fields.count, id: \.self) { index in
                    let field = approval.fields[index]
                    ApprovalFieldRow(label: field.label, value: field.value, palette: palette)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(palette.elevatedSurface.opacity(0.75), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
    }

    @ViewBuilder
    private var diffSection: some View {
        if !approval.diff.isEmpty && approval.isPending {
            ScrollView(.vertical) {
                Text(approval.diff)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(palette.inkSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxHeight: 130)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(palette.elevatedSurface.opacity(0.9), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
    }

    @ViewBuilder
    private var dangerSection: some View {
        if !approval.dangers.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(0..<approval.dangers.count, id: \.self) { index in
                    let item = approval.dangers[index]
                    ApprovalDangerRow(
                        title: item.label.isEmpty ? item.category : item.label,
                        reason: item.reason,
                        palette: palette
                    )
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(palette.danger.opacity(0.09), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
    }

    @ViewBuilder
    private var risksSection: some View {
        if !approval.risks.isEmpty && approval.isPending {
            VStack(alignment: .leading, spacing: 3) {
                ForEach(0..<approval.risks.count, id: \.self) { index in
                    HStack(alignment: .top, spacing: 6) {
                        Image(systemName: "exclamationmark.circle")
                            .font(.system(size: 10.5))
                            .foregroundStyle(palette.warning)
                            .padding(.top, 1)
                        Text(approval.risks[index])
                            .font(.system(size: 10.5))
                            .foregroundStyle(palette.inkSecondary)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var errorSection: some View {
        if let err = approval.errorMessage, !err.isEmpty {
            Text(err)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(palette.danger)
        }
    }

    @ViewBuilder
    private var actionsSection: some View {
        if approval.isPending {
            VStack(alignment: .leading, spacing: 8) {
                if approval.isSubmitting {
                    HStack(spacing: 6) {
                        ProgressView().controlSize(.small)
                        Text(L10n.tr(language, zh: "正在提交确认结果...", en: "Submitting decision..."))
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(palette.inkMuted)
                    }
                    .padding(.vertical, 4)
                } else {
                    primaryActionButton
                    dangerScopeButton
                    allowDenyRow
                }
            }
        }
    }

    @ViewBuilder
    private var primaryActionButton: some View {
        if approval.canOfferFullAccess {
            Button {
                onResolve("full", nil)
            } label: {
                VStack(spacing: 2) {
                    HStack(spacing: 6) {
                        Image(systemName: "checkmark.shield.fill")
                            .font(.system(size: 12))
                        Text(L10n.tr(language, zh: "本对话完全访问（后续不再询问）", en: "Full access for this chat"))
                            .font(.system(size: 12.5, weight: .semibold))
                    }
                    Text(L10n.tr(language, zh: "高危操作（删改敏感/系统文件等）仍会单独确认", en: "High-risk operations will still ask for confirmation"))
                        .font(.system(size: 9.5))
                        .opacity(0.88)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 9)
                .padding(.horizontal, 10)
            }
            .buttonStyle(.borderedProminent)
            .tint(palette.accentStrong)
        } else if approval.canOfferAlwaysAllow {
            Button {
                onResolve("always", "session")
            } label: {
                Label(
                    L10n.tr(language, zh: "本对话总是允许同类操作", en: "Always allow in this chat"),
                    systemImage: "checkmark.circle"
                )
                .font(.system(size: 12, weight: .semibold))
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .tint(palette.accentStrong)
        }
    }

    @ViewBuilder
    private var dangerScopeButton: some View {
        if approval.isDanger && !approval.noAlways && (approval.approvalUrl ?? "").isEmpty && !approval.dangerScopes.isEmpty {
            let preferredScope = approval.dangerScopes.contains("session") ? "session" : approval.dangerScopes[0]
            let labelText = preferredScope == "session"
                ? L10n.tr(language, zh: "本对话同类高危操作不再提示", en: "Allow this risk category in this chat")
                : L10n.tr(language, zh: "本次及后续放行此类操作", en: "Allow this risk category")
            Button {
                onResolve("always", preferredScope)
            } label: {
                Label(labelText, systemImage: "checkmark.shield")
                    .font(.system(size: 11.5, weight: .semibold))
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .tint(palette.warning)
        }
    }

    private var allowDenyRow: some View {
        HStack(spacing: 8) {
            Button {
                onResolve("allow", nil)
            } label: {
                Text(L10n.tr(language, zh: "允许本次", en: "Allow once"))
                    .font(.system(size: 12, weight: .semibold))
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .tint(approval.isDanger ? palette.danger : palette.accentStrong)

            Button {
                onResolve("deny", nil)
            } label: {
                Text(L10n.tr(language, zh: "拒绝", en: "Deny"))
                    .font(.system(size: 12, weight: .semibold))
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .tint(palette.inkMuted)
        }
    }
}

private struct ApprovalFieldRow: View {
    let label: String
    let value: String
    let palette: DragonClawPalette

    var body: some View {
        HStack(alignment: .top, spacing: 6) {
            if !label.isEmpty {
                Text("\(label):")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(palette.inkMuted)
            }
            Text(value)
                .font(.system(size: 10.5, design: .monospaced))
                .foregroundStyle(palette.inkPrimary)
                .lineLimit(2)
        }
    }
}

private struct ApprovalDangerRow: View {
    let title: String
    let reason: String
    let palette: DragonClawPalette

    var body: some View {
        HStack(alignment: .top, spacing: 6) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 10.5))
                .foregroundStyle(palette.danger)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 1) {
                if !title.isEmpty {
                    Text(title)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.danger)
                }
                if !reason.isEmpty {
                    Text(reason)
                        .font(.system(size: 10.5))
                        .foregroundStyle(palette.inkSecondary)
                }
            }
        }
    }
}

/// 连续的工具调用默认折叠：进行中折叠头滚动显示当前步骤，点按展开全部步骤。
private struct ToolCallsFoldView: View {
    let traces: [ToolCallTrace]
    let live: Bool
    let palette: DragonClawPalette
    let language: String

    @State private var isExpanded = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if traces.count < 2 {
            VStack(spacing: 6) {
                ForEach(traces, id: \.callId) { ToolCallRowView(trace: $0, palette: palette) }
            }
        } else {
            let summary = DragonClawHelpers.shared.toolFoldSummary(traces: traces, language: language)
            let active = summary.running || live
            VStack(spacing: 6) {
                Button {
                    withAnimation(reduceMotion ? nil : .spring(response: 0.36, dampingFraction: 0.86)) { isExpanded.toggle() }
                } label: {
                    header(summary: summary, active: active)
                }
                .buttonStyle(.plain)

                if isExpanded {
                    VStack(spacing: 6) {
                        ForEach(traces, id: \.callId) { ToolCallRowView(trace: $0, palette: palette) }
                    }
                    .padding(.leading, 8)
                    .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
        }
    }

    @ViewBuilder
    private func header(summary: ToolFoldSummary, active: Bool) -> some View {
        HStack(spacing: 8) {
            if active {
                ProgressView().controlSize(.mini)
            } else {
                Image(systemName: summary.failed > 0 ? "exclamationmark.circle.fill" : "checkmark.circle.fill")
                    .font(.system(size: 11.5))
                    .foregroundStyle(summary.failed > 0 ? palette.danger : palette.accentStrong)
            }
            ZStack(alignment: .leading) {
                if active {
                    currentStep(summary: summary)
                        .id("\(summary.currentIndex)|\(summary.currentName)|\(summary.currentDetail)")
                        .transition(.asymmetric(
                            insertion: .move(edge: .bottom).combined(with: .opacity),
                            removal: .move(edge: .top).combined(with: .opacity)
                        ))
                } else {
                    HStack(spacing: 6) {
                        Text(summary.title)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(palette.inkPrimary)
                        Text(summary.kinds)
                            .font(.system(size: 10.5))
                            .foregroundStyle(palette.inkMuted)
                            .lineLimit(1)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: 16)
            .clipped()
            .animation(reduceMotion ? nil : .spring(response: 0.32, dampingFraction: 0.9), value: summary.currentIndex)
            let meta = active ? summary.stepLabel : summary.failedLabel
            if !meta.isEmpty {
                Text(meta)
                    .font(.system(size: 10.5).monospacedDigit())
                    .foregroundStyle(active ? palette.inkMuted : palette.danger)
            }
            Image(systemName: "chevron.down")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(palette.inkMuted)
                .rotationEffect(.degrees(isExpanded ? 180 : 0))
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(
            (active ? palette.accentStrong.opacity(0.08) : palette.elevatedSurface.opacity(0.85)),
            in: RoundedRectangle(cornerRadius: 12, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(active ? palette.accentStrong.opacity(0.28) : palette.inkMuted.opacity(0.14), lineWidth: 1)
        )
        .contentShape(Rectangle())
    }

    @ViewBuilder
    private func currentStep(summary: ToolFoldSummary) -> some View {
        HStack(spacing: 6) {
            if reduceMotion {
                Text(summary.currentName)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(palette.inkPrimary)
            } else {
                TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { context in
                    let sweep = (context.date.timeIntervalSinceReferenceDate * 0.62).truncatingRemainder(dividingBy: 1.0)
                    let start = -0.6 + sweep * 2.2
                    Text(summary.currentName)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(
                            LinearGradient(
                                colors: [palette.inkPrimary, palette.accentStrong, palette.inkPrimary],
                                startPoint: UnitPoint(x: start, y: 0.5),
                                endPoint: UnitPoint(x: start + 0.55, y: 0.5)
                            )
                        )
                }
            }
            if !summary.currentDetail.isEmpty {
                Text(summary.currentDetail)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(palette.inkMuted)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

private struct ToolCallRowView: View {
    let trace: ToolCallTrace
    let palette: DragonClawPalette

    var body: some View {
        HStack(spacing: 8) {
            if trace.isFinished {
                Image(systemName: trace.ok ? "checkmark.circle.fill" : "xmark.circle.fill")
                    .font(.system(size: 11.5))
                    .foregroundStyle(trace.ok ? palette.accentStrong : palette.danger)
            } else {
                ProgressView().controlSize(.mini)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(trace.toolName)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(palette.inkPrimary)
                let detail = trace.summary.isEmpty ? trace.argsSummary : trace.summary
                if !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 10.5))
                        .foregroundStyle(palette.inkMuted)
                        .lineLimit(2)
                }
            }
            Spacer()
            if let ms = trace.durationMs {
                Text("\(ms.int64Value)ms")
                    .font(.system(size: 10.5).monospacedDigit())
                    .foregroundStyle(palette.inkMuted)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(palette.elevatedSurface.opacity(0.85), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

private struct ThinkingProcessCard: View {
    let thinking: String
    let isActivelyThinking: Bool
    @Binding var isExpanded: Bool
    let palette: DragonClawPalette
    let language: String

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        DisclosureGroup(isExpanded: $isExpanded) {
            SelectableTextView(thinking, size: 11.5, color: palette.inkSecondary)
                .padding(.top, 6)
        } label: {
            if isActivelyThinking && !reduceMotion {
                TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { context in
                    let t = context.date.timeIntervalSinceReferenceDate
                    let breath = (sin(t * 3.0) + 1.0) * 0.5
                    let sweep = (t * 0.62).truncatingRemainder(dividingBy: 1.0)
                    let shimmerStart = -0.6 + sweep * 2.2
                    let shimmerEnd = shimmerStart + 0.55

                    HStack(spacing: 7) {
                        Image(systemName: "brain.head.profile")
                            .font(.system(size: 11.5))
                            .foregroundStyle(palette.accentStrong.opacity(0.68 + 0.32 * breath))
                            .scaleEffect(0.96 + 0.06 * breath)

                        Text(L10n.tr(language, zh: "思考过程", en: "Thinking Process"))
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(
                                LinearGradient(
                                    colors: [
                                        palette.inkSecondary,
                                        palette.accentStrong,
                                        palette.isDark ? Color.white.opacity(0.92) : palette.accentStrong,
                                        palette.inkSecondary
                                    ],
                                    startPoint: UnitPoint(x: shimmerStart, y: 0.5),
                                    endPoint: UnitPoint(x: shimmerEnd, y: 0.5)
                                )
                            )

                        Spacer(minLength: 4)

                        SilkyThinkingWaveBars(t: t, palette: palette, barCount: 4, maxBarHeight: 11)
                    }
                }
            } else {
                HStack(spacing: 6) {
                    Image(systemName: "brain.head.profile")
                        .font(.system(size: 11.5))
                        .foregroundStyle(palette.accentStrong)
                    Text(L10n.tr(language, zh: "思考过程", en: "Thinking Process"))
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(palette.inkSecondary)
                    if isActivelyThinking {
                        Spacer(minLength: 4)
                        Circle()
                            .fill(palette.accentStrong.opacity(0.8))
                            .frame(width: 6, height: 6)
                    }
                }
            }
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 8)
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

private struct SilkyThinkingWave: View {
    let palette: DragonClawPalette
    var barCount: Int = 3
    var maxBarHeight: CGFloat = 10

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if reduceMotion {
            Circle()
                .fill(palette.accentStrong.opacity(0.8))
                .frame(width: 6, height: 6)
        } else {
            TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { context in
                SilkyThinkingWaveBars(
                    t: context.date.timeIntervalSinceReferenceDate,
                    palette: palette,
                    barCount: barCount,
                    maxBarHeight: maxBarHeight
                )
            }
        }
    }
}

private struct SilkyThinkingWaveBars: View {
    let t: TimeInterval
    let palette: DragonClawPalette
    let barCount: Int
    let maxBarHeight: CGFloat

    var body: some View {
        HStack(spacing: 2.5) {
            ForEach(0..<barCount, id: \.self) { index in
                let wave = (sin(t * 4.4 - Double(index) * 0.85) + 1.0) * 0.5
                let minBarHeight: CGFloat = 3.5
                let height = minBarHeight + (maxBarHeight - minBarHeight) * CGFloat(wave)
                Capsule(style: .continuous)
                    .fill(palette.accentStrong.opacity(0.45 + 0.55 * wave))
                    .frame(width: 2.5, height: height)
            }
        }
        .frame(height: maxBarHeight)
        .accessibilityHidden(true)
    }
}

private struct ChatShimmerSkeletonView: View {
    let palette: DragonClawPalette
    @State private var phase: CGFloat = -0.7

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Spacer(minLength: 80)
                skeletonBlock(width: 176, height: 40, radius: 18)
            }

            assistantSkeletonCard(lineWidths: [0.92, 0.78, 0.52])

            HStack {
                Spacer(minLength: 100)
                skeletonBlock(width: 138, height: 38, radius: 18)
            }

            assistantSkeletonCard(lineWidths: [0.88, 0.64])
        }
        .onAppear {
            withAnimation(.linear(duration: 1.25).repeatForever(autoreverses: false)) {
                phase = 1.7
            }
        }
    }

    private func assistantSkeletonCard(lineWidths: [CGFloat]) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Circle()
                .fill(palette.chipSurface)
                .frame(width: 28, height: 28)
                .overlay(shimmerSweep(in: Circle()))

            VStack(alignment: .leading, spacing: 10) {
                skeletonBlock(width: 96, height: 12, radius: 6)

                GeometryReader { geo in
                    VStack(alignment: .leading, spacing: 9) {
                        ForEach(Array(lineWidths.enumerated()), id: \.offset) { _, ratio in
                            skeletonBlock(width: max(60, geo.size.width * ratio), height: 14, radius: 7)
                        }
                    }
                }
                .frame(height: CGFloat(lineWidths.count) * 23)
                .padding(14)
                .background(palette.cardSurface.opacity(0.75), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(shimmerSweep(in: RoundedRectangle(cornerRadius: 18, style: .continuous)))

                HStack(spacing: 8) {
                    skeletonBlock(width: 66, height: 26, radius: 13)
                    skeletonBlock(width: 66, height: 26, radius: 13)
                }
            }
        }
    }

    private func skeletonBlock(width: CGFloat, height: CGFloat, radius: CGFloat) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        return shape
            .fill(palette.inkMuted.opacity(palette.isDark ? 0.22 : 0.14))
            .frame(width: width, height: height)
            .overlay(shimmerSweep(in: shape))
            .clipShape(shape)
    }

    private func shimmerSweep<S: Shape>(in shape: S) -> some View {
        GeometryReader { geo in
            let w = geo.size.width
            LinearGradient(
                colors: [
                    Color.clear,
                    palette.isDark ? Color.white.opacity(0.24) : Color.white.opacity(0.75),
                    Color.clear
                ],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            .frame(width: max(w * 0.65, 60))
            .offset(x: phase * max(w, 180))
        }
        .clipShape(shape)
        .allowsHitTesting(false)
    }
}

private struct VoiceConversationModal: View {
    @Bindable var voiceChat: VoiceChatController
    @Bindable var store: DragonClawStore

    @State private var pulseRing = false

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    private var isWaitingForAiReply: Bool {
        let isGenerating = store.isStreaming || (store.activeDesktopBusy && store.activeDesktopSession != nil)
        guard isGenerating else { return false }
        guard let last = store.messages.last else { return true }
        if last.isUser { return true }
        return last.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            last.thinking.isEmpty &&
            last.toolCalls.isEmpty
    }

    private var liveAssistantText: String {
        if let streamingMsg = store.messages.last(where: { !$0.isUser }), !streamingMsg.content.isEmpty,
           voiceChat.phase == .thinking || voiceChat.phase == .speaking {
            let clean = MarkdownParser.shared.toSpeechText(raw: streamingMsg.content)
            return clean.isEmpty ? streamingMsg.content : clean
        }
        return voiceChat.assistantTranscript
    }

    private var statusTitle: String {
        switch voiceChat.phase {
        case .listening:
            return voiceChat.speechRecorder.hasDetectedSpeech
                ? L10n.tr(lang, zh: "正在聆听…", en: "Listening…")
                : L10n.tr(lang, zh: "请开始说话", en: "Speak now")
        case .transcribing:
            return L10n.tr(lang, zh: "正在识别…", en: "Transcribing…")
        case .thinking:
            return L10n.tr(lang, zh: "思考中…", en: "Thinking…")
        case .speaking:
            return L10n.tr(lang, zh: "正在回复…", en: "Speaking…")
        case .paused, .idle:
            return L10n.tr(lang, zh: "已暂停", en: "Paused")
        }
    }

    private var orbScale: CGFloat {
        switch voiceChat.phase {
        case .listening:
            return 0.94 + voiceChat.speechRecorder.audioLevel * 0.34
        case .speaking, .thinking:
            return pulseRing ? 1.12 : 0.96
        case .transcribing:
            return 1.03
        case .paused, .idle:
            return 0.92
        }
    }

    var body: some View {
        ZStack {
            DragonClawBackdrop(palette: palette)

            VStack(spacing: 22) {
                HStack {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(voiceChat.phase == .paused ? palette.inkMuted : palette.accentStrong)
                            .frame(width: 8, height: 8)
                        Text(store.activeModelDisplayName)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.inkPrimary)
                            .lineLimit(1)

                        Menu {
                            if !store.readAloudVoices.isEmpty {
                                ForEach(store.readAloudVoices, id: \.id) { voice in
                                    Button {
                                        store.updateVoicePersona(voice.id)
                                    } label: {
                                        if store.selectedVoicePersona == voice.id {
                                            Label(voice.localizedLabel(language: lang), systemImage: "checkmark")
                                        } else {
                                            Text(voice.localizedLabel(language: lang))
                                        }
                                    }
                                }
                            } else {
                                ForEach(VoicePersonaCatalog.shared.presets, id: \.id) { preset in
                                    Button {
                                        store.updateVoicePersona(preset.id)
                                    } label: {
                                        if store.selectedVoicePersona == preset.id {
                                            Label(preset.localizedLabel(language: lang), systemImage: "checkmark")
                                        } else {
                                            Text(preset.localizedLabel(language: lang))
                                        }
                                    }
                                }
                            }
                        } label: {
                            HStack(spacing: 3) {
                                Text("· \(store.selectedVoiceDisplayName)")
                                    .font(.caption2.weight(.semibold))
                                Image(systemName: "chevron.down")
                                    .font(.system(size: 8.5, weight: .bold))
                            }
                            .foregroundStyle(palette.accentStrong)
                            .lineLimit(1)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .glassEffect(.regular.interactive(), in: Capsule())

                    Spacer()

                    Button {
                        voiceChat.cycleAudioRoute()
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: voiceChat.audioRoute.systemIconName(hasExternalOutput: voiceChat.hasExternalAudioOutput))
                                .font(.system(size: 13, weight: .semibold))
                            Text(voiceChat.audioRoute.title(language: lang, hasExternalOutput: voiceChat.hasExternalAudioOutput))
                                .font(.caption.weight(.semibold))
                                .lineLimit(1)
                        }
                        .foregroundStyle(voiceChat.audioRoute == .muted ? palette.inkMuted : palette.accentStrong)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .glassEffect(.regular.interactive(), in: Capsule())
                }
                .padding(.horizontal, 20)
                .padding(.top, 12)

                Spacer(minLength: 10)

                ZStack {
                    if voiceChat.phase == .listening {
                        VoiceInputHalo(samples: voiceChat.speechRecorder.waveformSamples,
                                       level: voiceChat.speechRecorder.audioLevel,
                                       color: palette.accentStrong)
                            .frame(width: 280, height: 280)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [palette.accent.opacity(0.28), palette.accentStrong.opacity(0.03)],
                                center: .center,
                                startRadius: 18,
                                endRadius: 120
                            )
                        )
                        .frame(width: 220, height: 220)
                        .scaleEffect(orbScale * 1.16)
                        .animation(.easeOut(duration: 0.14), value: voiceChat.speechRecorder.audioLevel)

                    Circle()
                        .fill(
                            LinearGradient(
                                colors: [palette.accentStrong, palette.accent],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                        .frame(width: 132, height: 132)
                        .scaleEffect(orbScale)
                        .shadow(color: palette.accentStrong.opacity(0.32), radius: 22, y: 10)
                        .overlay {
                            Image("DragonClawAvatar")
                                .resizable()
                                .scaledToFill()
                                .frame(width: 92, height: 92)
                                .clipShape(Circle())
                        }
                        .animation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true), value: pulseRing)
                        .animation(.easeOut(duration: 0.055), value: voiceChat.speechRecorder.audioLevel)
                        .onTapGesture {
                            if voiceChat.phase == .speaking || voiceChat.phase == .thinking {
                                voiceChat.interruptAndSpeak()
                            } else if voiceChat.phase == .listening {
                                voiceChat.submitCurrentListeningTurn()
                            } else {
                                voiceChat.togglePause()
                            }
                        }
                }

                VStack(spacing: 6) {
                    Text(statusTitle)
                        .font(.system(size: 17, weight: .bold, design: .rounded))
                        .foregroundStyle(palette.inkPrimary)

                    if voiceChat.phase == .speaking || voiceChat.phase == .thinking {
                        Text(L10n.tr(lang, zh: "轻触头像可打断", en: "Tap avatar to interrupt"))
                            .font(.caption)
                            .foregroundStyle(palette.inkMuted)
                    }
                }

                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        if let err = voiceChat.errorText, !err.isEmpty {
                            HStack(spacing: 8) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .foregroundStyle(palette.danger)
                                Text(err)
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(palette.danger)
                            }
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(palette.danger.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
                        }

                        if !voiceChat.userTranscript.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(L10n.tr(lang, zh: "你", en: "You"))
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(palette.accentStrong)
                                Text(voiceChat.userTranscript)
                                    .font(.subheadline)
                                    .foregroundStyle(palette.inkPrimary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .glassEffect(.regular.tint(palette.accent.opacity(0.10)), in: RoundedRectangle(cornerRadius: 16))
                        }

                        if !liveAssistantText.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Dragon Claw")
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(palette.inkMuted)
                                Text(liveAssistantText)
                                    .font(.subheadline)
                                    .foregroundStyle(palette.inkPrimary)
                                    .lineSpacing(3)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 16))
                        }
                    }
                    .padding(.horizontal, 20)
                }
                .frame(maxHeight: 220)

                Spacer(minLength: 8)

                HStack(spacing: 24) {
                    Button {
                        voiceChat.togglePause()
                    } label: {
                        Image(systemName: voiceChat.phase == .paused ? "mic.fill" : "pause.fill")
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(palette.inkPrimary)
                            .frame(width: 56, height: 56)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .glassEffect(.regular.interactive(), in: .circle)

                    if voiceChat.phase == .listening {
                        Button {
                            voiceChat.submitCurrentListeningTurn()
                        } label: {
                            Image(systemName: "arrow.up")
                                .font(.system(size: 20, weight: .bold))
                                .foregroundStyle(.white)
                                .frame(width: 66, height: 66)
                                .background(palette.accentStrong, in: Circle())
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                    } else if voiceChat.phase == .speaking || voiceChat.phase == .thinking {
                        Button {
                            voiceChat.interruptAndSpeak()
                        } label: {
                            Image(systemName: "hand.raised.fill")
                                .font(.system(size: 20, weight: .bold))
                                .foregroundStyle(.white)
                                .frame(width: 66, height: 66)
                                .background(palette.accentStrong, in: Circle())
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                    } else {
                        ProgressView()
                            .frame(width: 66, height: 66)
                            .glassEffect(.regular, in: .circle)
                    }

                    Button {
                        voiceChat.endSession()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 19, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 56, height: 56)
                            .background(palette.danger, in: Circle())
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                }
                .padding(.bottom, 28)
            }
        }
        .onAppear {
            pulseRing = true
        }
    }
}

/// A mirrored history of the microphone envelope; silence stays quiet without a timer.
private struct VoiceInputHalo: View {
    let samples: [CGFloat]
    let level: CGFloat
    let color: Color

    var body: some View {
        Canvas { context, size in
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            let radius = min(size.width, size.height) * 0.32
            for index in 0..<64 {
                let sampleIndex = index < 32 ? index : 63 - index
                let sample = samples[min(sampleIndex, samples.count - 1)]
                let amplitude = max(0, min(1, (sample - 0.12) / 0.88))
                let current = max(0, min(1, (level - 0.12) / 0.88))
                let angle = Double(index) * .pi * 2 / 64 - .pi / 2
                let length = 3 + amplitude * 26 + current * 12
                var path = Path()
                path.move(to: CGPoint(x: center.x + CGFloat(cos(angle)) * radius,
                                      y: center.y + CGFloat(sin(angle)) * radius))
                path.addLine(to: CGPoint(x: center.x + CGFloat(cos(angle)) * (radius + length),
                                         y: center.y + CGFloat(sin(angle)) * (radius + length)))
                context.stroke(path, with: .color(color.opacity(0.22 + amplitude * 0.55)),
                               style: StrokeStyle(lineWidth: 3, lineCap: .round))
            }
        }
    }
}

/// 录音对话回复中的交互式“完整文字”区块：每段带时间戳一键试听 + 点击说话人打开标记/强化声纹面板。
private struct RecordingTranscriptSectionView: View {
    let recordingId: String
    let lines: [RecordingTranscriptLine]
    let token: String
    let baseUrl: String
    let clipAudio: SettingsAudioPlayer?
    let palette: DragonClawPalette
    let language: String
    let onTapSpeaker: (RecordingTranscriptLine) -> Void
    let onClipError: (String) -> Void

    private var recordingUrl: String {
        "\(DragonClawHelpers.shared.normalizeBaseUrl(rawUrl: baseUrl))/api/device-recordings/\(recordingId)"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(L10n.tr(language, zh: "完整文字", en: "Transcript"))
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(palette.inkPrimary)
                Spacer(minLength: 4)
                Text(L10n.tr(language, zh: "点时间试听 · 点人名标记", en: "Tap time to listen · speaker to tag"))
                    .font(.caption2)
                    .foregroundStyle(palette.inkMuted)
            }

            VStack(alignment: .leading, spacing: 12) {
                ForEach(lines, id: \.index) { line in
                    let clipKey = "chat-line:\(recordingId):\(line.index)"
                    let isPlaying = clipAudio?.key == clipKey
                    let isLoading = isPlaying && (clipAudio?.loading == true)
                    let until = min(line.endSeconds, line.startSeconds + 15.0)

                    VStack(alignment: .leading, spacing: 5) {
                        HStack(spacing: 6) {
                            Button {
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                clipAudio?.toggle(
                                    clipKey,
                                    address: recordingUrl,
                                    token: token,
                                    from: line.startSeconds,
                                    until: until
                                ) {
                                    onClipError(L10n.tr(language, zh: "这段声音放不出来", en: "This audio cannot be played"))
                                }
                            } label: {
                                HStack(spacing: 4) {
                                    if isLoading {
                                        ProgressView()
                                            .controlSize(.mini)
                                            .scaleEffect(0.75)
                                    } else {
                                        Image(systemName: isPlaying ? "stop.fill" : "play.fill")
                                            .font(.system(size: 9.5, weight: .bold))
                                    }
                                    Text(line.timeLabel)
                                        .font(.caption2.monospacedDigit().weight(.semibold))
                                }
                                .foregroundStyle(isPlaying ? .white : palette.accentStrong)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(
                                    isPlaying ? palette.accentStrong : palette.accent.opacity(0.12),
                                    in: Capsule()
                                )
                            }
                            .buttonStyle(.plain)

                            if !line.speaker.isEmpty {
                                let isUnknown = line.isUnknownSpeaker
                                let chipTint = isUnknown ? palette.warning : palette.accentStrong
                                Button {
                                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                    onTapSpeaker(line)
                                } label: {
                                    HStack(spacing: 4) {
                                        Text(line.speaker)
                                            .font(.caption.weight(.semibold))
                                            .lineLimit(1)
                                        Image(systemName: "pencil")
                                            .font(.system(size: 9.5, weight: .bold))
                                            .opacity(0.8)
                                    }
                                    .foregroundStyle(chipTint)
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 4)
                                    .background(chipTint.opacity(isUnknown ? 0.16 : 0.11), in: Capsule())
                                    .overlay(
                                        Capsule()
                                            .strokeBorder(chipTint.opacity(isUnknown ? 0.42 : 0.25), lineWidth: 0.7)
                                    )
                                }
                                .buttonStyle(.plain)
                            }
                            Spacer(minLength: 0)
                        }

                        if !line.text.isEmpty {
                            Text(line.text)
                                .font(.subheadline)
                                .foregroundStyle(palette.inkPrimary)
                                .lineSpacing(3)
                                .fixedSize(horizontal: false, vertical: true)
                                .textSelection(.enabled)
                        }
                    }
                }
            }
        }
    }
}
