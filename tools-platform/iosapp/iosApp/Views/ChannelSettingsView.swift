import SwiftUI
import shared

// MARK: - WeChat & WeLink, approval push (super admin)

struct ChannelsDestinationView: View {
    let store: DragonClawStore
    let openWeb: (String) -> Void

    @State private var statuses: [String: ChannelStatusItem] = [:]
    @State private var tests: [String: ChannelTestResponse] = [:]
    @State private var errors: [String: String] = [:]
    @State private var busy = ""
    @State private var turnOff: String?
    @State private var push = ApprovalPushModel()

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    private func title(_ channel: String) -> String {
        channel == "weixin" ? L10n.tr(lang, zh: "微信助理", en: "WeChat assistant") : L10n.tr(lang, zh: "WeLink 助理", en: "WeLink assistant")
    }

    var body: some View {
        List {
            ForEach(["weixin", "welink"], id: \.self) { channel in
                Section { card(channel) }.settingsRows(palette)
            }
            ApprovalPushSection(store: store, push: push)
            Section {
                SettingsWebLink(title: L10n.tr(lang, zh: "扫码登录、谁能提问、群发等（网页完整版）", en: "QR sign-in, who may ask, broadcasts and more (web)"), palette: palette) { openWeb("channels") }
            }
            .settingsRows(palette)
        }
        .settingsList(palette)
        .refreshable { await load() }
        .settingsPage(L10n.tr(lang, zh: "微信与 WeLink", en: "WeChat & WeLink"), palette)
        // On the page and not on the section: modifiers on a section are applied to each of its rows.
        .task { await push.load(store) }
        .sheet(isPresented: $push.picking) {
            ApprovalTargetPicker(store: store, channel: push.channel, chosen: push.targets) { push.targets = $0 }
        }
        .task {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(15))
            }
        }
        .alert(
            L10n.tr(lang, zh: "停用\(title(turnOff ?? ""))？", en: "Turn off the \(title(turnOff ?? ""))?"),
            isPresented: Binding(get: { turnOff != nil }, set: { if !$0 { turnOff = nil } }),
            presenting: turnOff
        ) { channel in
            Button(L10n.tr(lang, zh: "取消", en: "Cancel"), role: .cancel) {}
            Button(L10n.tr(lang, zh: "停用", en: "Turn off"), role: .destructive) { enable(channel, false) }
        } message: { _ in
            Text(L10n.tr(lang, zh: "停用后，大家在那边发的消息不会有人回，审批和提醒也推送不过去。登录信息会保留。", en: "Messages sent there will not be answered, and approvals and reminders will not be delivered. The sign-in is kept."))
        }
    }

    private func state(_ status: ChannelStatusItem?) -> (String, Color) {
        guard let status else { return (L10n.tr(lang, zh: "正在读取…", en: "Loading…"), palette.inkMuted) }
        if status.disabledByIntranet { return (L10n.tr(lang, zh: "这个网络里用不了", en: "Not available on this network"), palette.warning) }
        if !status.configured { return (L10n.tr(lang, zh: "还没设置", en: "Not set up"), palette.inkMuted) }
        if !status.enabled { return (L10n.tr(lang, zh: "已停用", en: "Off"), palette.inkMuted) }
        if status.connected { return (L10n.tr(lang, zh: "在线", en: "Online"), palette.accentStrong) }
        if ["starting", "reconnecting", "connecting"].contains(status.runtime.state) { return (L10n.tr(lang, zh: "正在连接", en: "Connecting"), palette.warning) }
        return (L10n.tr(lang, zh: "没连上", en: "Offline"), palette.danger)
    }

    private func facts(_ channel: String, _ status: ChannelStatusItem) -> String {
        var parts: [String] = []
        if channel == "weixin" && status.connected {
            let polled = SettingsTime.text(iso: status.lastPollAt)
            if !polled.isEmpty { parts.append(L10n.tr(lang, zh: "上次检查消息 \(polled)", en: "Last checked for messages \(polled)")) }
        }
        if let summary = status.summary, summary.users + summary.groups > 0 {
            parts.append(L10n.tr(lang, zh: "\(summary.users) 个联系人", en: "\(summary.users) contacts"))
            if summary.groups > 0 { parts.append(L10n.tr(lang, zh: "\(summary.groups) 个群", en: "\(summary.groups) groups")) }
        }
        return parts.joined(separator: " · ")
    }

    private func card(_ channel: String) -> some View {
        let status = statuses[channel]
        let now = state(status)
        return VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 11) {
                Image(systemName: channel == "weixin" ? "message.fill" : "bubble.left.and.bubble.right.fill")
                    .foregroundStyle(palette.accentStrong)
                    .frame(width: 26)
                VStack(alignment: .leading, spacing: 3) {
                    Text(title(channel)).font(.subheadline.weight(.bold)).foregroundStyle(palette.inkPrimary)
                    HStack(spacing: 6) {
                        Circle().fill(now.1).frame(width: 7, height: 7)
                        Text(now.0).font(.footnote).foregroundStyle(palette.inkSecondary)
                    }
                }
                Spacer(minLength: 4)
                if busy == "enable:\(channel)" {
                    ProgressView().controlSize(.small)
                } else if let status, status.configured, !status.disabledByIntranet {
                    Toggle(title(channel), isOn: Binding(get: { status.enabled }, set: { if $0 { enable(channel, true) } else { turnOff = channel } }))
                        .labelsHidden()
                        .tint(palette.accentStrong)
                        .disabled(!busy.isEmpty)
                }
            }
            if let status {
                let line = facts(channel, status)
                if !line.isEmpty { SettingsHint(line, palette) }
                if status.stale { SettingsHint(L10n.tr(lang, zh: "设置改过了，重新连接后生效。", en: "Settings changed. Reconnect to apply them."), palette) }
                if status.disabledByIntranet {
                    if !status.problem.isEmpty { SettingsHint(status.problem, palette) }
                } else {
                    SettingsNotice(text: status.problem, isError: true, palette: palette)
                }
            }
            SettingsNotice(text: errors[channel] ?? "", isError: true, palette: palette)
            if let test = tests[channel] {
                ForEach(Array(test.steps.enumerated()), id: \.offset) { _, step in
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        Image(systemName: step.ok ? "checkmark.circle.fill" : "exclamationmark.circle.fill").foregroundStyle(step.ok ? palette.accentStrong : palette.danger)
                        Text([step.label, step.detail].filter { !$0.isEmpty }.joined(separator: "：")).foregroundStyle(palette.inkSecondary)
                    }
                    .font(.footnote)
                }
            }
            if let status, !status.disabledByIntranet {
                if !status.configured {
                    SettingsAction(title: L10n.tr(lang, zh: "去设置", en: "Set up"), icon: "arrow.up.right.square", palette: palette) { openWeb("channels") }
                } else {
                    WrapLayout(spacing: 8) {
                        if status.enabled {
                            SettingsAction(title: L10n.tr(lang, zh: "重新连接", en: "Reconnect"), busy: busy == "restart:\(channel)", palette: palette) {
                                run("restart:\(channel)", channel) { statuses[channel] = try await sdkCall { store.sdk.restartChannel(token: store.token, channel: channel, onSuccess: $0, onError: $1) } }
                            }
                        }
                        SettingsAction(title: L10n.tr(lang, zh: "测试", en: "Test"), busy: busy == "test:\(channel)", palette: palette) {
                            tests[channel] = nil
                            run("test:\(channel)", channel) {
                                tests[channel] = try await sdkCall { store.sdk.testChannel(token: store.token, channel: channel, onSuccess: $0, onError: $1) }
                                await load()
                            }
                        }
                    }
                    .disabled(!busy.isEmpty)
                    if busy == "test:\(channel)" { SettingsHint(L10n.tr(lang, zh: "最多要等 40 秒。", en: "This can take up to 40 seconds."), palette) }
                }
            }
        }
        .padding(.vertical, 3)
    }

    private func load() async {
        for channel in ["weixin", "welink"] {
            do {
                statuses[channel] = try await sdkCall { store.sdk.fetchChannelStatus(token: store.token, channel: channel, onSuccess: $0, onError: $1) }
                errors[channel] = nil
            } catch let failure {
                errors[channel] = failure.localizedDescription
            }
        }
    }

    private func enable(_ channel: String, _ next: Bool) {
        tests[channel] = nil
        run("enable:\(channel)", channel) {
            statuses[channel] = try await sdkCall { store.sdk.setChannelEnabled(token: store.token, channel: channel, enabled: next, onSuccess: $0, onError: $1) }
        }
    }

    private func run(_ key: String, _ channel: String, _ call: @escaping () async throws -> Void) {
        busy = key
        errors[channel] = nil
        Task {
            do { try await call() } catch let failure { errors[channel] = failure.localizedDescription }
            busy = ""
        }
    }
}

// MARK: - Approval push

@MainActor
@Observable
private final class ApprovalPushModel {
    var overview: ApprovalPushOverview?
    var saved = ApprovalPushSettings(enabled: false, channel: "", targets: [], delaySec: 0)
    var enabled = false
    var channel = ""
    var targets: [ApprovalPushTarget] = []
    var delay: Int32 = 0
    var busy = ""
    var error = ""
    var notice = ""
    var picking = false

    var draft: ApprovalPushSettings { ApprovalPushSettings(enabled: enabled, channel: channel, targets: targets, delaySec: delay) }

    func adopt(_ settings: ApprovalPushSettings) {
        saved = settings
        enabled = settings.enabled
        channel = settings.channel
        targets = settings.targets
        delay = settings.delaySec
    }

    func load(_ store: DragonClawStore) async {
        guard overview == nil else { return }
        do {
            let data: ApprovalPushOverview = try await sdkCall { store.sdk.fetchApprovalPushSettings(token: store.token, onSuccess: $0, onError: $1) }
            adopt(data.settings)
            overview = data
        } catch let failure {
            error = failure.localizedDescription
        }
    }
}

private struct ApprovalPushSection: View {
    let store: DragonClawStore
    @Bindable var push: ApprovalPushModel

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    var body: some View {
        Section(L10n.tr(lang, zh: "审批推送", en: "Approval push")) {
            if let overview = push.overview {
                content(overview)
            } else if push.error.isEmpty {
                ProgressView().frame(maxWidth: .infinity)
            }
            if !push.error.isEmpty { SettingsNotice(text: push.error, isError: true, palette: palette) }
            if !push.notice.isEmpty { SettingsNotice(text: push.notice, palette: palette) }
        }
        .settingsRows(palette)
    }

    @ViewBuilder
    private func content(_ data: ApprovalPushOverview) -> some View {
        let current = data.channels.first { $0.channel == push.channel }
        let anyOnline = data.channels.contains { $0.ok }
        Toggle(isOn: Binding(
            get: { push.enabled },
            // Turning off needs nothing else, so it is saved at once.
            set: { next in if next { push.enabled = true } else { save(ApprovalPushSettings(enabled: false, channel: push.saved.channel, targets: push.saved.targets, delaySec: push.saved.delaySec)) } }
        )) {
            VStack(alignment: .leading, spacing: 2) {
                Text(L10n.tr(lang, zh: "没人处理时推送给我选的人", en: "Notify the people I choose when nobody responds")).font(.subheadline).foregroundStyle(palette.inkPrimary)
                SettingsHint(L10n.tr(lang, zh: "智能体要执行敏感操作时会等你批准。对方回复“批准 码”就能放行。", en: "Agents wait for approval before sensitive actions. Replying \"approve CODE\" lets them continue."), palette)
            }
        }
        .tint(palette.accentStrong)
        .disabled(!data.canConfigure || !push.busy.isEmpty || !(push.enabled || anyOnline))
        if !anyOnline && !push.enabled {
            SettingsHint(L10n.tr(lang, zh: "先连上微信或 WeLink，才能推送。", en: "Connect WeChat or WeLink first."), palette)
        }
        if push.enabled {
            VStack(alignment: .leading, spacing: 9) {
                WrapLayout(spacing: 7) {
                    ForEach(data.channels, id: \.channel) { item in
                        SettingsChip(title: item.title(language: lang), selected: item.channel == push.channel, palette: palette) {
                            guard item.channel != push.channel else { return }
                            push.channel = item.channel
                            push.targets = item.channel == push.saved.channel ? push.saved.targets : []
                        }
                        .disabled(!item.ok && item.channel != push.channel)
                    }
                }
                if let current, !current.ok {
                    SettingsNotice(text: current.reason, isError: true, palette: palette)
                } else if let current, !current.canReply {
                    SettingsHint(L10n.tr(lang, zh: "这个方式只能提醒，不能直接回复批准。", en: "This way only reminds; it cannot be approved by reply."), palette)
                }
            }
            .padding(.vertical, 2)
            ForEach(push.targets, id: \.key) { target in
                HStack(spacing: 10) {
                    Image(systemName: target.kind == "group" ? "person.2" : "person").foregroundStyle(palette.inkMuted).frame(width: 22)
                    Text(target.name.isEmpty ? target.id : target.name).font(.subheadline).foregroundStyle(palette.inkPrimary)
                    Spacer()
                    Button { push.targets.removeAll { $0.key == target.key } } label: { Image(systemName: "xmark").font(.footnote).foregroundStyle(palette.inkMuted).padding(6).contentShape(Rectangle()) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(L10n.tr(lang, zh: "移除", en: "Remove"))
                }
            }
            Button { push.picking = true } label: {
                Label(
                    push.targets.isEmpty ? L10n.tr(lang, zh: "选择发给谁", en: "Choose who gets it") : L10n.tr(lang, zh: "选择联系人", en: "Choose people"),
                    systemImage: "person.badge.plus"
                )
                .font(.subheadline)
                .foregroundStyle(palette.accentStrong)
            }
            Picker(L10n.tr(lang, zh: "多久没人处理再推送", en: "Push after"), selection: $push.delay) {
                ForEach(data.delays.map { $0.int32Value }, id: \.self) { Text(delayName($0)).tag($0) }
            }
            .font(.subheadline)
            .tint(palette.accentStrong)
            WrapLayout(spacing: 8) {
                SettingsAction(title: L10n.tr(lang, zh: "保存", en: "Save"), busy: push.busy == "save", primary: true, palette: palette) { save(push.draft) }
                    .disabled(push.draft.isEqual(push.saved))
                SettingsAction(title: L10n.tr(lang, zh: "发一条测试", en: "Send a test"), busy: push.busy == "test", palette: palette, action: test)
            }
            .disabled(push.targets.isEmpty || current?.ok != true || !push.busy.isEmpty)
            .padding(.vertical, 2)
        }
        if let last = data.lastPush {
            let time = SettingsTime.text(iso: last.at)
            SettingsHint(last.ok ? L10n.tr(lang, zh: "上次推送 \(time)，成功", en: "Last push \(time), delivered") : L10n.tr(lang, zh: "上次推送 \(time)，失败：\(last.error)", en: "Last push \(time) failed: \(last.error)"), palette)
        }
    }

    private func delayName(_ seconds: Int32) -> String {
        if seconds == 0 { return L10n.tr(lang, zh: "马上", en: "At once") }
        if seconds < 60 { return L10n.tr(lang, zh: "\(seconds) 秒", en: "\(seconds) s") }
        return L10n.tr(lang, zh: "\(seconds / 60) 分钟", en: "\(seconds / 60) min")
    }

    private func save(_ next: ApprovalPushSettings) {
        run("save") {
            push.adopt(try await sdkCall { store.sdk.saveApprovalPushSettings(token: store.token, settings: next, onSuccess: $0, onError: $1) })
            push.notice = L10n.tr(lang, zh: "已保存", en: "Saved")
        }
    }

    private func test() {
        let settings = push.draft
        run("test") {
            let result: ApprovalPushTestResponse = try await sdkCall { store.sdk.testApprovalPush(token: store.token, settings: settings, onSuccess: $0, onError: $1) }
            let failed = result.results.filter { !$0.ok }
            if failed.isEmpty {
                push.notice = L10n.tr(lang, zh: "已发给 \(result.sent) 个", en: "Sent to \(result.sent)")
            } else {
                push.error = failed.map { "\($0.name.isEmpty ? $0.id : $0.name)：\($0.error)" }.joined(separator: "\n")
            }
        }
    }

    private func run(_ key: String, _ call: @escaping () async throws -> Void) {
        push.busy = key
        push.error = ""
        push.notice = ""
        Task {
            do { try await call() } catch let failure { push.error = failure.localizedDescription }
            push.busy = ""
        }
    }
}

private struct ApprovalTargetPicker: View {
    let store: DragonClawStore
    let channel: String
    @State var chosen: [ApprovalPushTarget]
    let onDone: ([ApprovalPushTarget]) -> Void

    @State private var items: [ChannelTargetItem]?
    @State private var query = ""
    @State private var error = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let palette = store.palette
        let lang = store.language
        NavigationStack {
            List {
                Section {
                    if !error.isEmpty { SettingsNotice(text: error, isError: true, palette: palette) }
                    if let items {
                        if items.isEmpty { SettingsHint(L10n.tr(lang, zh: "没有可以推送的人。对方要先和助理说过一次话。", en: "Nobody to notify. A person has to message the assistant once first."), palette) }
                        ForEach(items, id: \.key) { row($0, palette, lang) }
                    } else if error.isEmpty {
                        ProgressView().frame(maxWidth: .infinity)
                    }
                }
                .settingsRows(palette)
            }
            .settingsList(palette)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: L10n.tr(lang, zh: "搜索名字", en: "Search by name"))
            .settingsPage(L10n.tr(lang, zh: "审批发给谁", en: "Who gets approvals"), palette)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L10n.tr(lang, zh: "取消", en: "Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.tr(lang, zh: "选好了（\(chosen.count)）", en: "Done (\(chosen.count))")) { onDone(chosen); dismiss() }
                }
            }
        }
        .tint(palette.accentStrong)
        .preferredColorScheme(store.colorScheme)
        .task(id: query) {
            if !query.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
            guard !Task.isCancelled else { return }
            do {
                // The personal WeLink account has no contact list of its own; it uses the assistant's.
                let found: [ChannelTargetItem] = try await sdkCall {
                    store.sdk.fetchChannelTargets(
                        token: store.token,
                        channel: channel == "weixin" ? "weixin" : "welink",
                        kind: channel == "weixin" ? "user" : "",
                        query: query.trimmingCharacters(in: .whitespaces),
                        pushableOnly: channel != "welink-cli",
                        onSuccess: $0,
                        onError: $1
                    )
                }
                // A slower answer to an earlier search must not replace the current one.
                if !Task.isCancelled { items = found; error = "" }
            } catch let failure {
                if !Task.isCancelled { error = failure.localizedDescription }
            }
        }
    }

    private func row(_ item: ChannelTargetItem, _ palette: DragonClawPalette, _ lang: String) -> some View {
        let on = chosen.contains { $0.key == item.key }
        return Button {
            if on { chosen.removeAll { $0.key == item.key } } else { chosen.append(ApprovalPushTarget(kind: item.kind, id: item.id, name: item.name)) }
        } label: {
            HStack(spacing: 11) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? palette.accentStrong : palette.inkMuted)
                Text(item.name.isEmpty ? item.id : item.name).font(.subheadline).foregroundStyle(palette.inkPrimary)
                Spacer()
                if item.kind == "group" { Text(L10n.tr(lang, zh: "群", en: "Group")).font(.caption).foregroundStyle(palette.inkMuted) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!on && chosen.count >= 20)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
