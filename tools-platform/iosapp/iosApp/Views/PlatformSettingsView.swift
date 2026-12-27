import SwiftUI
import shared

// Settings pages for the parts of the platform that are used often from a phone.
// Wording and behaviour match the Android app; rarely used options open on the web.

extension AiProfileItem: @retroactive Identifiable {}

// MARK: - AI models & providers (admin)

struct AiModelsDestinationView: View {
    let store: DragonClawStore
    let openWeb: (String) -> Void

    @State private var settings: AiSettingsOverview?
    @State private var error = ""
    @State private var busy = ""
    @State private var openRow = ""
    @State private var showAll: Set<String> = []
    @State private var tests: [String: AiConnectionTestResult] = [:]
    @State private var keyTarget: AiProfileItem?

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    var body: some View {
        VStack(spacing: 0) {
            SettingsNotice(text: error, isError: true, palette: palette).padding(.horizontal, 16).padding(.top, 8)
            List {
                if let settings {
                    Section {
                        Toggle(isOn: Binding(
                            get: { settings.autoSwitchEnabled },
                            set: { next in change("auto") { store.sdk.setAiAutoSwitch(token: store.token, enabled: next, onSuccess: $0, onError: $1) } }
                        )) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L10n.tr(lang, zh: "主模型出错时自动换一个", en: "Switch automatically when the main model fails"))
                                    .font(.subheadline)
                                    .foregroundStyle(palette.inkPrimary)
                                SettingsHint(L10n.tr(lang, zh: "只换到已填好密钥的其他对话模型", en: "Only to other chat models whose key is set"), palette)
                            }
                        }
                        .tint(palette.accentStrong)
                        .disabled(!busy.isEmpty)
                    }
                    .settingsRows(palette)
                    category("chat", L10n.tr(lang, zh: "对话模型", en: "Chat"), settings)
                    category("image", L10n.tr(lang, zh: "绘图模型", en: "Images"), settings)
                    category("video", L10n.tr(lang, zh: "视频模型", en: "Video"), settings)
                    Section {
                        SettingsWebLink(title: L10n.tr(lang, zh: "新增供应商、改地址和参数（网页完整版）", en: "Add providers, change addresses and parameters (web)"), palette: palette) { openWeb("ai") }
                    }
                    .settingsRows(palette)
                } else if error.isEmpty {
                    SettingsLoadingRow()
                }
            }
            .settingsList(palette)
            .refreshable { await load() }
        }
        .settingsPage(L10n.tr(lang, zh: "AI 模型", en: "AI Models"), palette)
        .task { await load() }
        .sheet(item: $keyTarget) { profile in
            AiKeyForm(store: store, profile: profile) { next in
                settings = next
                tests = tests.filter { !$0.key.hasPrefix("\(profile.id):") }
                store.loadModels()
            }
        }
    }

    @ViewBuilder
    private func category(_ kind: String, _ title: String, _ settings: AiSettingsOverview) -> some View {
        let matching = settings.profiles.filter { kind == "chat" ? $0.isChat : $0.category == kind }
        let profiles = matching.filter { $0.isActive } + matching.filter { !$0.isActive }
        ForEach(profiles, id: \.id) { profile in
            Section {
                header(profile)
                let all = showAll.contains(profile.id) || profile.models.count <= 6
                ForEach(all ? profile.models : Array(profile.models.prefix(5)), id: \.self) { model in
                    modelRow(profile, model)
                }
                if !all {
                    Button(L10n.tr(lang, zh: "显示全部 \(profile.models.count) 个", en: "Show all \(profile.models.count)")) { showAll.insert(profile.id) }
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(palette.accentStrong)
                }
            } header: {
                if profile.id == profiles.first?.id {
                    VStack(alignment: .leading, spacing: 5) {
                        Text(title)
                        if kind == "chat" {
                            Text(L10n.tr(lang, zh: "点模型名可以设为默认或测试连接；关掉开关，它就不再出现在对话的模型列表里。", en: "Tap a model to make it the default or test it. Turn it off to remove it from the model list in chats."))
                                .font(.footnote)
                                .foregroundStyle(palette.inkMuted)
                        }
                    }
                    .textCase(nil)
                }
            }
            .settingsRows(palette)
        }
    }

    private func header(_ profile: AiProfileItem) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(profile.name)
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(palette.inkPrimary)
                        .lineLimit(1)
                    if profile.isActive { SettingsPill(L10n.tr(lang, zh: "正在使用", en: "In use"), palette.accentStrong) }
                    if profile.locked { SettingsPill(L10n.tr(lang, zh: "平台公共", en: "Shared"), palette.info) }
                }
                Text([profile.host, keyState(profile)].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(profile.keyReady || profile.locked ? palette.inkMuted : palette.danger)
            }
            Spacer(minLength: 0)
            if !profile.locked && profile.needsKey {
                SettingsAction(
                    title: profile.hasApiKey ? L10n.tr(lang, zh: "换密钥", en: "Change key") : L10n.tr(lang, zh: "填密钥", en: "Set key"),
                    icon: "key",
                    palette: palette
                ) { keyTarget = profile }
            }
        }
        .padding(.vertical, 2)
    }

    private func keyState(_ profile: AiProfileItem) -> String {
        if !profile.needsKey { return L10n.tr(lang, zh: "不需要密钥", en: "No key needed") }
        if !profile.hasApiKey { return L10n.tr(lang, zh: "还没填密钥", en: "Key not set") }
        if !profile.keyLooksValid { return L10n.tr(lang, zh: "密钥格式不对", en: "Key looks wrong") }
        if !profile.maskedApiKey.isEmpty { return L10n.tr(lang, zh: "密钥 \(profile.maskedApiKey)", en: "Key \(profile.maskedApiKey)") }
        return L10n.tr(lang, zh: "密钥已设置", en: "Key set")
    }

    private func modelRow(_ profile: AiProfileItem, _ model: String) -> some View {
        let key = "\(profile.id):\(model)"
        let isDefault = profile.isDefault(modelName: model)
        let enabled = profile.isEnabled(modelName: model)
        return VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 10) {
                Button {
                    withAnimation(.snappy) { openRow = openRow == key ? "" : key }
                } label: {
                    Text(model)
                        .font(.subheadline.weight(isDefault ? .semibold : .regular))
                        .foregroundStyle(enabled ? palette.inkPrimary : palette.inkMuted)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, minHeight: 30, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if isDefault {
                    SettingsPill(L10n.tr(lang, zh: "默认", en: "Default"), palette.accentStrong)
                } else if busy == "enable:\(key)" || busy == "default:\(key)" {
                    ProgressView().controlSize(.small)
                } else if profile.isChat && !profile.locked {
                    Toggle(model, isOn: Binding(
                        get: { enabled },
                        set: { next in change("enable:\(key)") { store.sdk.setAiModelEnabled(token: store.token, profile: profile, model: model, enabled: next, onSuccess: $0, onError: $1) } }
                    ))
                    .labelsHidden()
                    .tint(palette.accentStrong)
                    .disabled(!busy.isEmpty)
                } else {
                    Image(systemName: "ellipsis").foregroundStyle(palette.inkMuted)
                }
            }
            if openRow == key {
                WrapLayout(spacing: 8) {
                    // A shared profile is read only: a team can use its main model as the default, not another one.
                    if !isDefault && (!profile.locked || model == profile.model) {
                        SettingsAction(title: L10n.tr(lang, zh: "设为默认", en: "Make default"), busy: busy == "default:\(key)", palette: palette) {
                            change("default:\(key)") { store.sdk.setDefaultAiModel(token: store.token, profile: profile, model: model, onSuccess: $0, onError: $1) }
                        }
                        .disabled(!busy.isEmpty || !profile.keyReady)
                    }
                    SettingsAction(title: L10n.tr(lang, zh: "测试连接", en: "Test"), busy: busy == "test:\(key)", palette: palette) { test(profile, model, key) }
                        .disabled(!busy.isEmpty)
                }
                if !profile.isChat { SettingsHint(L10n.tr(lang, zh: "测试会真的生成一次，可能产生费用。", en: "Testing generates something for real and may cost money."), palette) }
            }
            if let result = tests[key] {
                if result.success {
                    let seconds = String(format: "%.1f", max(0.1, Double(result.durationMs) / 1000))
                    SettingsNotice(text: L10n.tr(lang, zh: "可以用，\(seconds) 秒回复", en: "Works, replied in \(seconds) s"), palette: palette)
                } else {
                    // What to do first; the provider's own words after it, for whoever has to look it up.
                    SettingsNotice(text: result.hint.isEmpty ? result.error : result.hint, isError: true, palette: palette)
                    if !result.hint.isEmpty && !result.error.isEmpty { SettingsHint(String(result.error.prefix(300)), palette) }
                }
            }
        }
        .padding(.vertical, 2)
    }

    private func load() async {
        do {
            settings = try await sdkCall { store.sdk.fetchAiSettings(token: store.token, onSuccess: $0, onError: $1) }
            error = ""
        } catch let failure {
            error = failure.localizedDescription
        }
    }

    private func change(_ key: String, _ call: @escaping (@escaping (AiSettingsOverview) -> Void, @escaping (String) -> Void) -> TaskHandle) {
        busy = key
        error = ""
        Task {
            do {
                settings = try await sdkCall(call)
                store.loadModels()
            } catch let failure {
                error = failure.localizedDescription
            }
            busy = ""
        }
    }

    private func test(_ profile: AiProfileItem, _ model: String, _ key: String) {
        busy = "test:\(key)"
        tests[key] = nil
        Task {
            do {
                tests[key] = try await sdkCall { store.sdk.testAiModel(token: store.token, profile: profile, model: model, onSuccess: $0, onError: $1) }
            } catch let failure {
                tests[key] = AiConnectionTestResult(success: false, model: model, durationMs: 0, reply: "", error: failure.localizedDescription, details: nil)
            }
            busy = ""
        }
    }
}

private struct AiKeyForm: View {
    let store: DragonClawStore
    let profile: AiProfileItem
    let onSaved: (AiSettingsOverview) -> Void

    @State private var draft = ""
    @FocusState private var focused: Bool

    var body: some View {
        let lang = store.language
        SettingsForm(title: profile.name, confirm: L10n.tr(lang, zh: "保存", en: "Save"), ready: !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, store: store) {
            onSaved(try await sdkCall { store.sdk.updateAiApiKey(token: store.token, profileId: profile.id, apiKey: draft, onSuccess: $0, onError: $1) })
        } content: {
            SecureField(L10n.tr(lang, zh: "新的 API 密钥", en: "New API key"), text: $draft)
                .textContentType(.oneTimeCode) // Keeps iOS from offering to save it as a website password.
                .focused($focused)
            SettingsHint(L10n.tr(lang, zh: "保存后马上生效，旧密钥会被换掉。", en: "Takes effect at once and replaces the old key."), store.palette)
        }
        .onAppear { focused = true }
    }
}

// MARK: - Vault

struct VaultDestinationView: View {
    private struct Entry: Identifiable, Equatable {
        let id: String
        let name: String
        let isLogin: Bool
    }
    private struct Shown: Equatable {
        let id: String
        let text: String
    }

    let store: DragonClawStore

    @State private var vault: VaultOverview?
    @State private var tab = 0
    @State private var query = ""
    @State private var error = ""
    @State private var notice = ""
    @State private var openId = ""
    @State private var edit: VaultEditTarget?
    @State private var ask: Entry?
    @State private var remove: Entry?
    @State private var shown: Shown?
    @Environment(\.scenePhase) private var scenePhase

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    private func matches(_ text: String) -> Bool {
        let wanted = query.trimmingCharacters(in: .whitespaces)
        return wanted.isEmpty || text.localizedCaseInsensitiveContains(wanted)
    }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 8) {
                Picker("", selection: $tab) {
                    Text(L10n.tr(lang, zh: "网站登录", en: "Logins") + (vault.map { " \($0.logins.count)" } ?? "")).tag(0)
                    Text(L10n.tr(lang, zh: "密钥", en: "Secrets") + (vault.map { " \($0.secrets.count)" } ?? "")).tag(1)
                }
                .pickerStyle(.segmented)
                SettingsNotice(text: error, isError: true, palette: palette)
                SettingsNotice(text: notice, palette: palette)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            List {
                if let vault {
                    if tab == 0 { logins(vault) } else { secrets(vault) }
                } else if error.isEmpty {
                    SettingsLoadingRow()
                }
            }
            .settingsList(palette)
            .refreshable { await load() }
        }
        .settingsPage(L10n.tr(lang, zh: "保险箱", en: "Vault"), palette)
        .task { await load() }
        .task(id: shown) {
            guard shown != nil else { return }
            try? await Task.sleep(for: .seconds(30))
            if !Task.isCancelled { shown = nil }
        }
        .onChange(of: tab) { openId = ""; query = ""; notice = ""; shown = nil }
        // Nothing readable is left in the app switcher.
        .onChange(of: scenePhase) { _, phase in if phase != .active { shown = nil } }
        .sheet(item: $edit) { target in VaultEditForm(store: store, target: target) { saved(L10n.tr(lang, zh: "已保存", en: "Saved")) } }
        .sheet(item: $ask) { target in
            VaultPasswordForm(store: store, id: target.id, name: target.name, isLogin: target.isLogin) { shown = Shown(id: target.id, text: $0) }
        }
        .alert(
            L10n.tr(lang, zh: "删除“\(remove?.name ?? "")”？", en: "Delete \"\(remove?.name ?? "")\"?"),
            isPresented: Binding(get: { remove != nil }, set: { if !$0 { remove = nil } }),
            presenting: remove
        ) { target in
            Button(L10n.tr(lang, zh: "取消", en: "Cancel"), role: .cancel) {}
            Button(L10n.tr(lang, zh: "删除", en: "Delete"), role: .destructive) { delete(target) }
        } message: { _ in
            Text(L10n.tr(lang, zh: "删除后不能恢复。用到它的自动登录或智能体任务会失败。", en: "This cannot be undone. Automatic sign-ins and agent tasks that use it will fail."))
        }
    }

    @ViewBuilder
    private func logins(_ vault: VaultOverview) -> some View {
        intro(
            L10n.tr(lang, zh: "电脑上的 Dragon 浏览器用这些账号自动登录。只有你自己能看到，密码加密保存。", en: "The Dragon browser on your computer signs in with these. Only you can see them; passwords are stored encrypted."),
            add: L10n.tr(lang, zh: "添加网站登录", en: "Add login"),
            total: vault.logins.count
        ) { edit = VaultEditTarget(login: nil, secret: nil, isLogin: true) }
        let found = vault.logins.filter { matches("\($0.origin) \($0.username) \($0.label)") }
        Section {
            if found.isEmpty { empty(L10n.tr(lang, zh: "还没有保存的登录。", en: "No saved logins yet.")) }
            ForEach(found, id: \.id) { item in
                row(
                    Entry(id: item.id, name: "\(item.host)（\(item.username)）", isLogin: true),
                    title: item.host,
                    subtitle: [item.username, item.label].filter { !$0.isEmpty }.joined(separator: " · "),
                    lastUsedAt: item.lastUsedAt?.int64Value,
                    icon: "globe",
                    reveal: L10n.tr(lang, zh: "看密码", en: "Show password"),
                    onEdit: { edit = VaultEditTarget(login: item, secret: nil, isLogin: true) }
                ) {
                    Toggle(L10n.tr(lang, zh: "打开登录页时自动填写", en: "Fill in on the sign-in page"), isOn: Binding(get: { item.autoFill }, set: { autoFill(item, $0, item.autoSubmit) }))
                    Toggle(L10n.tr(lang, zh: "填好后自动点登录", en: "Then sign in automatically"), isOn: Binding(get: { item.autoFill && item.autoSubmit }, set: { autoFill(item, item.autoFill, $0) }))
                        .disabled(!item.autoFill)
                }
            }
        }
        .settingsRows(palette)
        if query.isEmpty && !vault.neverSave.isEmpty {
            Section(L10n.tr(lang, zh: "不再询问保存的网站", en: "Sites that never ask to save")) {
                ForEach(vault.neverSave, id: \.self) { origin in
                    HStack {
                        Text(origin.components(separatedBy: "://").last ?? origin).font(.subheadline).foregroundStyle(palette.inkPrimary)
                        Spacer()
                        SettingsAction(title: L10n.tr(lang, zh: "恢复询问", en: "Ask again"), palette: palette) {
                            run { try await sdkRun { store.sdk.allowVaultSite(token: store.token, origin: origin, onSuccess: $0, onError: $1) } }
                        }
                    }
                }
            }
            .settingsRows(palette)
        }
    }

    @ViewBuilder
    private func secrets(_ vault: VaultOverview) -> some View {
        intro(
            L10n.tr(lang, zh: "智能体干活时按名称取用这些密钥，不会把内容写进对话。只有你自己能看到。", en: "Agents use these secrets by name and never write them into chats. Only you can see them."),
            add: L10n.tr(lang, zh: "添加密钥", en: "Add secret"),
            total: vault.secrets.count
        ) { edit = VaultEditTarget(login: nil, secret: nil, isLogin: false) }
        let found = vault.secrets.filter { matches("\($0.name) \($0.label)") }
        Section {
            if found.isEmpty { empty(L10n.tr(lang, zh: "还没有保存的密钥。", en: "No saved secrets yet.")) }
            ForEach(found, id: \.id) { item in
                row(
                    Entry(id: item.id, name: item.name, isLogin: false),
                    title: item.name,
                    subtitle: [VaultEditForm.categoryName(item.category, lang), item.label].filter { !$0.isEmpty }.joined(separator: " · "),
                    lastUsedAt: item.lastUsedAt?.int64Value,
                    icon: "key",
                    reveal: L10n.tr(lang, zh: "看内容", en: "Show value"),
                    onEdit: { edit = VaultEditTarget(login: nil, secret: item, isLogin: false) }
                ) { EmptyView() }
            }
        }
        .settingsRows(palette)
    }

    private func intro(_ hint: String, add: String, total: Int, action: @escaping () -> Void) -> some View {
        Section {
            SettingsHint(hint, palette)
            Button(action: action) { Label(add, systemImage: "plus").font(.subheadline.weight(.semibold)).foregroundStyle(palette.accentStrong) }
            if total > 5 { SettingsSearchField(text: $query, prompt: L10n.tr(lang, zh: "搜索", en: "Search"), palette: palette) }
        }
        .settingsRows(palette)
    }

    private func empty(_ text: String) -> some View {
        SettingsHint(query.isEmpty ? text : L10n.tr(lang, zh: "没有找到。", en: "Nothing found."), palette)
    }

    private func row<Extra: View>(
        _ entry: Entry,
        title: String,
        subtitle: String,
        lastUsedAt: Int64?,
        icon: String,
        reveal: String,
        onEdit: @escaping () -> Void,
        @ViewBuilder extra: () -> Extra
    ) -> some View {
        let plain = shown?.id == entry.id ? shown?.text : nil
        let more = extra()
        return DisclosureGroup(isExpanded: Binding(get: { openId == entry.id }, set: { openId = $0 ? entry.id : ""; shown = nil })) {
            if let plain {
                VStack(alignment: .leading, spacing: 6) {
                    Text(plain).font(.footnote.monospaced()).foregroundStyle(palette.inkPrimary).textSelection(.enabled)
                    SettingsHint(L10n.tr(lang, zh: "30 秒后自动隐藏", en: "Hides itself after 30 seconds"), palette)
                }
            }
            WrapLayout(spacing: 8) {
                if let plain {
                    SettingsAction(title: L10n.tr(lang, zh: "复制", en: "Copy"), icon: "doc.on.doc", palette: palette) {
                        SettingsClipboard.copySensitive(plain)
                        notice = L10n.tr(lang, zh: "已复制", en: "Copied")
                    }
                    SettingsAction(title: L10n.tr(lang, zh: "隐藏", en: "Hide"), icon: "eye.slash", palette: palette) { shown = nil }
                } else {
                    SettingsAction(title: reveal, icon: "eye", palette: palette) { ask = entry }
                }
                SettingsAction(title: L10n.tr(lang, zh: "修改", en: "Edit"), icon: "pencil", palette: palette, action: onEdit)
                SettingsAction(title: L10n.tr(lang, zh: "删除", en: "Delete"), icon: "trash", danger: true, palette: palette) { remove = entry }
            }
            .padding(.vertical, 2)
            more.font(.subheadline).tint(palette.accentStrong)
        } label: {
            HStack(spacing: 11) {
                Image(systemName: icon).foregroundStyle(palette.accentStrong).frame(width: 22)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(palette.inkPrimary)
                    if !subtitle.isEmpty { Text(subtitle).font(.footnote).foregroundStyle(palette.inkSecondary) }
                    let used = SettingsTime.text(lastUsedAt)
                    Text(used.isEmpty ? L10n.tr(lang, zh: "还没用过", en: "Never used") : L10n.tr(lang, zh: "上次使用 \(used)", en: "Last used \(used)"))
                        .font(.caption)
                        .foregroundStyle(palette.inkMuted)
                }
            }
        }
        .tint(palette.inkMuted)
    }

    private func load() async {
        do {
            vault = try await sdkCall { store.sdk.fetchVault(token: store.token, onSuccess: $0, onError: $1) }
            error = ""
        } catch let failure {
            error = failure.localizedDescription
        }
    }

    private func saved(_ message: String) {
        notice = message
        Task { await load() }
    }

    private func run(_ done: String = "", _ call: @escaping () async throws -> Void) {
        Task {
            do {
                try await call()
                notice = done
                await load()
            } catch let failure {
                error = failure.localizedDescription
            }
        }
    }

    private func autoFill(_ item: VaultLoginItem, _ fill: Bool, _ submit: Bool) {
        run { try await sdkRun { store.sdk.setVaultAutoFill(token: store.token, id: item.id, autoFill: fill, autoSubmit: submit, onSuccess: $0, onError: $1) } }
    }

    private func delete(_ target: Entry) {
        openId = ""
        run(L10n.tr(lang, zh: "已删除", en: "Deleted")) {
            try await sdkRun {
                target.isLogin
                    ? store.sdk.deleteVaultLogin(token: store.token, id: target.id, onSuccess: $0, onError: $1)
                    : store.sdk.deleteVaultSecret(token: store.token, id: target.id, onSuccess: $0, onError: $1)
            }
        }
    }
}

private struct VaultPasswordForm: View {
    let store: DragonClawStore
    let id: String
    let name: String
    let isLogin: Bool
    let onShown: (String) -> Void

    @State private var password = ""
    @FocusState private var focused: Bool

    var body: some View {
        let lang = store.language
        SettingsForm(title: L10n.tr(lang, zh: "确认是你本人", en: "Confirm it is you"), confirm: L10n.tr(lang, zh: "查看", en: "Show"), ready: !password.isEmpty, store: store) {
            onShown(try await sdkCall {
                isLogin
                    ? store.sdk.revealVaultLogin(token: store.token, id: id, accountPassword: password, onSuccess: $0, onError: $1)
                    : store.sdk.revealVaultSecret(token: store.token, id: id, accountPassword: password, onSuccess: $0, onError: $1)
            })
        } content: {
            SettingsHint(L10n.tr(lang, zh: "输入 Dragon Claw 的登录密码，查看“\(name)”。", en: "Enter your Dragon Claw password to see \"\(name)\"."), store.palette)
            SecureField(L10n.tr(lang, zh: "登录密码", en: "Password"), text: $password)
                .textContentType(.password)
                .focused($focused)
        }
        .onAppear { focused = true }
    }
}

struct VaultEditTarget: Identifiable {
    let login: VaultLoginItem?
    let secret: VaultSecretItem?
    let isLogin: Bool
    var id: String { login?.id ?? secret?.id ?? "new" }
    var isNew: Bool { login == nil && secret == nil }
}

private struct VaultEditForm: View {
    let store: DragonClawStore
    let target: VaultEditTarget
    let onSaved: () -> Void

    @State private var name: String
    @State private var url = ""
    @State private var value = ""
    @State private var label: String
    @State private var category: String

    init(store: DragonClawStore, target: VaultEditTarget, onSaved: @escaping () -> Void) {
        self.store = store
        self.target = target
        self.onSaved = onSaved
        _name = State(initialValue: target.login?.username ?? target.secret?.name ?? "")
        _label = State(initialValue: target.login?.label ?? target.secret?.label ?? "")
        _category = State(initialValue: target.secret?.category ?? "api_key")
    }

    static func categoryName(_ category: String, _ lang: String) -> String {
        switch category {
        case "api_key": return L10n.tr(lang, zh: "API 密钥", en: "API key")
        case "token": return L10n.tr(lang, zh: "访问令牌", en: "Token")
        case "cert": return L10n.tr(lang, zh: "证书或私钥", en: "Certificate or key")
        default: return L10n.tr(lang, zh: "其他", en: "Other")
        }
    }

    private var title: String {
        let lang = store.language
        if target.isNew { return target.isLogin ? L10n.tr(lang, zh: "添加网站登录", en: "Add login") : L10n.tr(lang, zh: "添加密钥", en: "Add secret") }
        return target.login?.host ?? target.secret?.name ?? ""
    }

    var body: some View {
        let lang = store.language
        let palette = store.palette
        let keep = target.isNew ? "" : L10n.tr(lang, zh: "（不改就留空）", en: " (leave blank to keep)")
        let filled = !name.trimmingCharacters(in: .whitespaces).isEmpty && (!target.isNew || !value.isEmpty)
        SettingsForm(title: title, confirm: L10n.tr(lang, zh: "保存", en: "Save"), ready: filled && (!target.isLogin || !target.isNew || !url.isEmpty), store: store) {
            let id = target.isNew ? "" : target.id
            try await sdkRun {
                target.isLogin
                    ? store.sdk.saveVaultLogin(token: store.token, id: id, url: url, username: name, password: value, label: label, onSuccess: $0, onError: $1)
                    : store.sdk.saveVaultSecret(token: store.token, id: id, name: name, value: value, category: category, label: label, onSuccess: $0, onError: $1)
            }
            onSaved()
        } content: {
            if target.isLogin {
                if target.isNew {
                    TextField(L10n.tr(lang, zh: "网址，例如 example.com/login", en: "Site address, e.g. example.com/login"), text: $url).keyboardType(.URL)
                }
                TextField(L10n.tr(lang, zh: "用户名", en: "Username"), text: $name)
                SecureField(L10n.tr(lang, zh: "密码", en: "Password") + keep, text: $value).textContentType(.oneTimeCode)
            } else {
                if target.isNew {
                    VStack(alignment: .leading, spacing: 4) {
                        TextField(L10n.tr(lang, zh: "名称，例如 GITHUB_TOKEN", en: "Name, e.g. GITHUB_TOKEN"), text: $name)
                        Text(L10n.tr(lang, zh: "只能用字母、数字和 _ . -", en: "Letters, digits and _ . - only")).font(.caption).foregroundStyle(palette.inkMuted)
                    }
                }
                Picker(L10n.tr(lang, zh: "类别", en: "Type"), selection: $category) {
                    ForEach(["api_key", "token", "cert", "other"], id: \.self) { Text(Self.categoryName($0, lang)).tag($0) }
                }
                if category == "cert" {
                    // Keys and certificates have several lines.
                    TextField(L10n.tr(lang, zh: "内容", en: "Value") + keep, text: $value, axis: .vertical).lineLimit(3...8).font(.footnote.monospaced())
                } else {
                    SecureField(L10n.tr(lang, zh: "内容", en: "Value") + keep, text: $value).textContentType(.oneTimeCode)
                }
            }
            TextField(L10n.tr(lang, zh: "备注（可以不填）", en: "Note (optional)"), text: $label)
        }
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
    }
}

// MARK: - Agent tools, Skills & MCP

struct AgentToolsDestinationView: View {
    let store: DragonClawStore
    let openWeb: (String) -> Void

    @State private var tab = 0
    @State private var skills: [ManagedSkillItem]?
    @State private var catalog: AgentToolCatalog?
    @State private var servers: McpServersResponse?
    @State private var hidden: Set<String> = []
    @State private var query = ""
    @State private var openGroup = ""
    @State private var busy = ""
    @State private var error = ""

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }
    private var isAdmin: Bool { store.role == "admin" || store.isSuper }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 8) {
                Picker("", selection: $tab) {
                    Text(L10n.tr(lang, zh: "技能", en: "Skills")).tag(0)
                    Text(L10n.tr(lang, zh: "工具", en: "Tools")).tag(1)
                    Text("MCP").tag(2)
                }
                .pickerStyle(.segmented)
                SettingsNotice(text: error, isError: true, palette: palette)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            List {
                switch tab {
                case 0: skillRows
                case 1: toolRows
                default: serverRows
                }
            }
            .settingsList(palette)
            .refreshable { await load(tab) }
        }
        .settingsPage(L10n.tr(lang, zh: "智能体工具", en: "Agent Tools"), palette)
        .task(id: tab) { query = ""; await load(tab) }
    }

    @ViewBuilder
    private var skillRows: some View {
        if let skills {
            if skills.isEmpty {
                Section { SettingsHint(L10n.tr(lang, zh: "还没有可用的技能。", en: "No Skills available yet."), palette) }.settingsRows(palette)
            } else {
                Section {
                    SettingsHint(
                        isAdmin
                            ? L10n.tr(lang, zh: "关掉的技能不会出现在对话里，内容还在，随时可以再打开。", en: "Skills that are off do not appear in chats. Their content is kept and they can be turned on again.")
                            : L10n.tr(lang, zh: "这些是你在对话里能用的技能。", en: "These are the Skills you can use in chats."),
                        palette
                    )
                    if skills.count > 5 { SettingsSearchField(text: $query, prompt: L10n.tr(lang, zh: "搜索技能", en: "Search Skills"), palette: palette) }
                }
                .settingsRows(palette)
                let wanted = query.trimmingCharacters(in: .whitespaces)
                let found = skills.filter { wanted.isEmpty || "\($0.id) \($0.name) \($0.nameEn) \($0.description_)".localizedCaseInsensitiveContains(wanted) }
                Section {
                    if found.isEmpty { SettingsHint(L10n.tr(lang, zh: "没有找到。", en: "Nothing found."), palette) }
                    ForEach(found, id: \.id) { skillRow($0) }
                }
                .settingsRows(palette)
            }
        } else if error.isEmpty {
            SettingsLoadingRow()
        }
    }

    private func skillRow(_ skill: ManagedSkillItem) -> some View {
        let on = !hidden.contains(skill.id)
        return HStack(spacing: 11) {
            Text(skill.icon.isEmpty ? "🧩" : skill.icon).font(.title3).frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(skill.title(language: lang)).font(.subheadline.weight(.semibold)).foregroundStyle(on ? palette.inkPrimary : palette.inkMuted).lineLimit(1)
                    if skill.shared { SettingsPill(L10n.tr(lang, zh: "平台公共", en: "Shared"), palette.info) }
                }
                let summary = skill.summary(language: lang)
                if !summary.isEmpty { Text(summary).font(.caption).foregroundStyle(palette.inkMuted).lineLimit(2) }
            }
            Spacer(minLength: 4)
            if busy == "skill:\(skill.id)" {
                ProgressView().controlSize(.small)
            } else if isAdmin {
                access(skill.title(language: lang), on) { next in
                    run("skill:\(skill.id)") {
                        try await sdkRun { store.sdk.setSkillEnabled(token: store.token, id: skill.id, enabled: next, onSuccess: $0, onError: $1) }
                        if next { hidden.remove(skill.id) } else { hidden.insert(skill.id) }
                        store.loadSkills()
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var toolRows: some View {
        if let catalog {
            Section {
                SettingsHint(
                    catalog.manage
                        ? L10n.tr(lang, zh: "开关决定团队账号能不能用；你自己始终可以用全部工具。改动从下一轮对话开始生效。", en: "Switches decide what team accounts may use. You can always use every tool. Changes apply from the next turn.")
                        : L10n.tr(lang, zh: "这些是你的账号在对话里能用的工具。", en: "These are the tools your account can use in chats."),
                    palette
                )
            }
            .settingsRows(palette)
            ForEach(catalog.groups, id: \.id) { group in
                Section {
                    groupRow(group, catalog.manage)
                    if openGroup == group.id {
                        ForEach(group.tools, id: \.name) { toolRow($0, group, catalog.manage) }
                    }
                }
                .settingsRows(palette)
            }
        } else if error.isEmpty {
            SettingsLoadingRow()
        }
    }

    private func groupRow(_ group: AgentToolGroup, _ manage: Bool) -> some View {
        HStack(spacing: 10) {
            Button {
                withAnimation(.snappy) { openGroup = openGroup == group.id ? "" : group.id }
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.inkMuted)
                        .rotationEffect(.degrees(openGroup == group.id ? 90 : 0))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(group.label).font(.subheadline.weight(.semibold)).foregroundStyle(palette.inkPrimary)
                        Text([L10n.tr(lang, zh: "\(group.tools.count) 个工具", en: "\(group.tools.count) tools"), group.note].filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(.caption)
                            .foregroundStyle(palette.inkMuted)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if busy == "group:\(group.id)" {
                ProgressView().controlSize(.small)
            } else if manage {
                access(L10n.tr(lang, zh: "向团队开放 \(group.label)", en: "Share \(group.label) with teams"), group.enabled) { setAccess("group", group.id, $0) }
            }
        }
    }

    private func toolRow(_ tool: AgentToolItem, _ group: AgentToolGroup, _ manage: Bool) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(tool.name).font(.footnote.monospaced()).foregroundStyle(palette.inkPrimary).lineLimit(1)
                    if !tool.kindLabel.isEmpty { Text(tool.kindLabel).font(.caption2).foregroundStyle(tool.kind == "read" ? palette.inkMuted : palette.warning) }
                }
                if !tool.summary.isEmpty { Text(tool.summary).font(.caption).foregroundStyle(palette.inkMuted) }
            }
            Spacer(minLength: 4)
            if busy == "tool:\(tool.name)" {
                ProgressView().controlSize(.small)
            } else if manage {
                access(tool.name, group.enabled && tool.enabled) { setAccess("tool", tool.name, $0) }.disabled(!group.enabled)
            }
        }
    }

    @ViewBuilder
    private var serverRows: some View {
        if let servers {
            if servers.servers.isEmpty {
                Section { SettingsHint(L10n.tr(lang, zh: "还没有 MCP 服务。", en: "No MCP servers yet."), palette) }.settingsRows(palette)
            }
            ForEach(servers.servers, id: \.id) { server in
                Section { serverRow(server, servers.manage) }.settingsRows(palette)
            }
            if servers.manage {
                Section {
                    SettingsWebLink(title: L10n.tr(lang, zh: "添加或修改 MCP 服务（网页完整版）", en: "Add or edit MCP servers (web)"), palette: palette) { openWeb("agentTools") }
                }
                .settingsRows(palette)
            }
        } else if error.isEmpty {
            SettingsLoadingRow()
        }
    }

    private func serverState(_ server: McpServerItem) -> (String, Color) {
        if !server.enabled || server.status == "disabled" { return (L10n.tr(lang, zh: "已停用", en: "Off"), palette.inkMuted) }
        switch server.status {
        case "ready": return (L10n.tr(lang, zh: "已连接", en: "Connected"), palette.accentStrong)
        case "error": return (L10n.tr(lang, zh: "连接失败", en: "Failed"), palette.danger)
        case "connecting": return (L10n.tr(lang, zh: "连接中", en: "Connecting"), palette.warning)
        default: return (L10n.tr(lang, zh: "用到时再连接", en: "Connects when needed"), palette.inkMuted)
        }
    }

    private func serverRow(_ server: McpServerItem, _ manage: Bool) -> some View {
        let state = serverState(server)
        return VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(server.name).font(.subheadline.weight(.semibold)).foregroundStyle(palette.inkPrimary).lineLimit(1)
                        SettingsPill(state.0, state.1)
                    }
                    Text([
                        server.tools.isEmpty ? "" : L10n.tr(lang, zh: "\(server.tools.count) 个工具", en: "\(server.tools.count) tools"),
                        server.trusted ? L10n.tr(lang, zh: "只读，不用审批", en: "Read-only, no approval") : L10n.tr(lang, zh: "每次调用要审批", en: "Asks before each call")
                    ].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(palette.inkMuted)
                }
                Spacer(minLength: 4)
                if busy == "mcp:\(server.id)" {
                    ProgressView().controlSize(.small)
                } else if manage {
                    access(server.name, server.enabled) { next in
                        run("mcp:\(server.id)") { replace(try await sdkCall { store.sdk.setMcpServerEnabled(token: store.token, id: server.id, enabled: next, onSuccess: $0, onError: $1) }) }
                    }
                }
            }
            SettingsNotice(text: server.error, isError: true, palette: palette)
            if manage && server.enabled {
                SettingsAction(title: L10n.tr(lang, zh: "测试连接", en: "Test"), busy: busy == "test:\(server.id)", palette: palette) {
                    run("test:\(server.id)") { replace(try await sdkCall { store.sdk.testMcpServer(token: store.token, id: server.id, onSuccess: $0, onError: $1) }) }
                }
                .disabled(!busy.isEmpty)
            }
        }
        .padding(.vertical, 2)
    }

    private func access(_ name: String, _ on: Bool, _ change: @escaping (Bool) -> Void) -> some View {
        Toggle(name, isOn: Binding(get: { on }, set: change)).labelsHidden().tint(palette.accentStrong).disabled(!busy.isEmpty)
    }

    private func replace(_ server: McpServerItem) {
        guard let current = servers else { return }
        servers = McpServersResponse(servers: current.servers.map { $0.id == server.id ? server : $0 }, manage: current.manage)
    }

    private func setAccess(_ scope: String, _ id: String, _ next: Bool) {
        run("\(scope):\(id)") {
            try await sdkRun { store.sdk.setAgentToolAccess(token: store.token, scope: scope, id: id, enabled: next, onSuccess: $0, onError: $1) }
            catalog = try await sdkCall { store.sdk.fetchAgentToolCatalog(token: store.token, onSuccess: $0, onError: $1) }
        }
    }

    private func run(_ key: String, _ call: @escaping () async throws -> Void) {
        busy = key
        error = ""
        Task {
            do { try await call() } catch let failure { error = failure.localizedDescription }
            busy = ""
        }
    }

    private func load(_ which: Int) async {
        error = ""
        do {
            switch which {
            case 0:
                let list: [ManagedSkillItem] = try await sdkCall { store.sdk.fetchManagedSkills(token: store.token, onSuccess: $0, onError: $1) }
                hidden = Set(list.filter { $0.hidden }.map { $0.id })
                skills = list
            case 1:
                catalog = try await sdkCall { store.sdk.fetchAgentToolCatalog(token: store.token, onSuccess: $0, onError: $1) }
            default:
                servers = try await sdkCall { store.sdk.fetchMcpServers(token: store.token, onSuccess: $0, onError: $1) }
            }
        } catch let failure {
            error = failure.localizedDescription
        }
    }
}
