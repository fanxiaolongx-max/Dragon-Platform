import AVFoundation
import SwiftUI
import UIKit
import shared

// MARK: - 1. Global Approval Inbox ("需要你")

struct ApprovalInboxDestinationView: View {
    @Bindable var store: DragonClawStore

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    var body: some View {
        List {
            if let err = store.approvalInboxError, !err.isEmpty {
                Section {
                    Text(err)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(palette.danger)
                }
                .listRowBackground(palette.danger.opacity(0.08))
            }

            if store.isLoadingApprovalInbox && store.approvalInboxItems.isEmpty {
                Section {
                    HStack {
                        Spacer()
                        ProgressView()
                        Spacer()
                    }
                    .padding(.vertical, 24)
                }
                .listRowBackground(Color.clear)
            } else if store.approvalInboxItems.isEmpty {
                Section {
                    VStack(spacing: 8) {
                        Image(systemName: "checkmark.shield")
                            .font(.system(size: 32, weight: .light))
                            .foregroundStyle(palette.accentStrong)
                        Text(L10n.tr(lang, zh: "暂无待审批项", en: "No pending approvals"))
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.inkPrimary)
                        Text(L10n.tr(lang, zh: "当智能体在任意对话请求关键工具或命令权限时，会集中出现在这里。", en: "Sensitive tool or command permission requests from any chat will appear here."))
                            .font(.caption)
                            .foregroundStyle(palette.inkMuted)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
                }
                .listRowBackground(palette.cardSurface)
            } else {
                Section {
                    ForEach(store.approvalInboxItems, id: \.id) { item in
                        let isBusy = store.resolvingInboxApprovalIds.contains(item.id)
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 8) {
                                Image(systemName: "hand.raised.fill")
                                    .foregroundStyle(.orange)
                                Text(item.title.isEmpty ? L10n.tr(lang, zh: "工具审批", en: "Tool Approval") : item.title)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(palette.inkPrimary)
                                    .lineLimit(2)
                                Spacer()
                                if !item.code.isEmpty {
                                    Text("#\(item.code)")
                                        .font(.caption2.monospaced().weight(.bold))
                                        .foregroundStyle(palette.accentStrong)
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 2)
                                        .background(palette.accent.opacity(0.14), in: Capsule())
                                }
                            }

                            HStack(spacing: 6) {
                                if !item.label.isEmpty {
                                    Text(item.label)
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(palette.inkPrimary)
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 2)
                                        .background(palette.chipSurface, in: Capsule())
                                }
                                if !item.tool.isEmpty {
                                    Text(item.tool)
                                        .font(.caption2.monospaced())
                                        .foregroundStyle(palette.inkMuted)
                                }
                            }

                            if !item.detail.isEmpty {
                                Text(item.detail)
                                    .font(.caption.monospaced())
                                    .foregroundStyle(palette.inkSecondary)
                                    .padding(8)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(palette.chipSurface.opacity(0.65), in: RoundedRectangle(cornerRadius: 8))
                            }

                            if !item.pushError.isEmpty {
                                Text(item.pushError)
                                    .font(.caption2)
                                    .foregroundStyle(.orange)
                            }

                            if store.approvalInboxCanApprove {
                                HStack(spacing: 10) {
                                    Button {
                                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                        store.resolveInboxApproval(item, decision: "allow")
                                    } label: {
                                        HStack(spacing: 5) {
                                            if isBusy {
                                                ProgressView().controlSize(.mini).tint(.white)
                                            } else {
                                                Image(systemName: "checkmark")
                                            }
                                            Text(L10n.tr(lang, zh: "允许执行", en: "Allow"))
                                        }
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.white)
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 8)
                                        .background(palette.accentStrong, in: RoundedRectangle(cornerRadius: 10))
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(isBusy)

                                    Button {
                                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                        store.resolveInboxApproval(item, decision: "deny")
                                    } label: {
                                        HStack(spacing: 5) {
                                            Image(systemName: "xmark")
                                            Text(L10n.tr(lang, zh: "拒绝", en: "Deny"))
                                        }
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(palette.danger)
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 8)
                                        .background(palette.danger.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(isBusy)
                                }
                                .padding(.top, 2)
                            } else {
                                Text(L10n.tr(lang, zh: "当前账号仅可查看此审批请求", en: "Read-only for current account"))
                                    .font(.caption2)
                                    .foregroundStyle(palette.inkMuted)
                            }
                        }
                        .padding(.vertical, 6)
                    }
                }
                .listRowBackground(palette.cardSurface)
                .listRowSeparatorTint(palette.hairLine)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(palette.elevatedSurface.ignoresSafeArea())
        .navigationTitle(L10n.tr(lang, zh: "待审批收件箱", en: "Approval Inbox"))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable {
            store.loadApprovalInbox()
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    store.loadApprovalInbox()
                } label: {
                    Image(systemName: "arrow.clockwise")
                }
            }
        }
        .onAppear {
            store.loadApprovalInbox()
        }
    }
}

// MARK: - 2. Desktop Agent Quotas & Settings (Admin / SuperAdmin)

struct DesktopQuotaAndSettingsDestinationView: View {
    @Bindable var store: DragonClawStore

    @State private var trendProvider = ""
    @State private var quotaResponse: DesktopAgentsQuotaResponse? = nil
    @State private var isLoadingQuotas = false
    @State private var quotaError: String? = nil

    @State private var owned = false
    @State private var notOwnedReason: String = ""
    @State private var isLoadingSettings = false
    @State private var isSavingSettings = false
    @State private var settingsError: String? = nil
    @State private var settingsSavedMessage: String? = nil

    @State private var enabled = false
    @State private var allowSend = true
    @State private var autoSync = true
    @State private var claudeAutomation = false
    @State private var providerCodex = true
    @State private var providerClaude = true
    @State private var providerAntigravity = true
    @State private var providerWorkbuddy = true

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    var body: some View {
        List {
            Section {
                if let err = quotaError, !err.isEmpty {
                    Text(err)
                        .font(.caption)
                        .foregroundStyle(palette.danger)
                } else if isLoadingQuotas && quotaResponse == nil {
                    HStack {
                        Spacer()
                        ProgressView()
                        Spacer()
                    }
                    .padding(.vertical, 12)
                } else if let resp = quotaResponse, !resp.providers.isEmpty {
                    ForEach(resp.providers, id: \.self) { provider in
                        let quota = resp.quotas[provider] as? DesktopProviderQuota
                        providerQuotaCard(provider: provider, quota: quota)
                            .padding(.vertical, 4)
                    }
                } else {
                    Text(L10n.tr(lang, zh: "未检测到已启用的桌面 Agent 额度。请先在下方开启连接。", en: "No active desktop agent quotas. Enable connection below first."))
                        .font(.caption)
                        .foregroundStyle(palette.inkMuted)
                }
            } header: {
                HStack {
                    Text(L10n.tr(lang, zh: "账户额度看板", en: "Account Quotas"))
                    Spacer()
                    Button {
                        loadQuotas(refresh: true)
                    } label: {
                        HStack(spacing: 4) {
                            if isLoadingQuotas {
                                ProgressView().controlSize(.mini)
                            } else {
                                Image(systemName: "arrow.clockwise")
                            }
                            Text(L10n.tr(lang, zh: "刷新额度", en: "Refresh"))
                        }
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(palette.accentStrong)
                    }
                    .disabled(isLoadingQuotas)
                }
            }
            .listRowBackground(palette.cardSurface)
            .listRowSeparatorTint(palette.hairLine)

            Section(L10n.tr(lang, zh: "桌面 Agent 连接开关", en: "Desktop Agent Connector")) {
                if let err = settingsError, !err.isEmpty {
                    Text(err)
                        .font(.caption)
                        .foregroundStyle(palette.danger)
                }
                if let msg = settingsSavedMessage, !msg.isEmpty {
                    Text(msg)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(palette.accentStrong)
                }

                if isLoadingSettings && !owned && notOwnedReason.isEmpty {
                    HStack {
                        Spacer()
                        ProgressView()
                        Spacer()
                    }
                } else if !owned && !notOwnedReason.isEmpty {
                    Text(notOwnedReason)
                        .font(.caption)
                        .foregroundStyle(palette.inkMuted)
                } else {
                    Toggle(L10n.tr(lang, zh: "启用本机桌面 Agent 连接", en: "Enable Desktop Agent"), isOn: $enabled)
                        .tint(palette.accentStrong)
                    Toggle(L10n.tr(lang, zh: "允许手机/网页端发送消息", en: "Allow Sending Messages"), isOn: $allowSend)
                        .tint(palette.accentStrong)
                    Toggle(L10n.tr(lang, zh: "后台自动同步会话", en: "Auto Background Sync"), isOn: $autoSync)
                        .tint(palette.accentStrong)
                    Toggle(L10n.tr(lang, zh: "Claude 桌面自动化", en: "Claude Desktop Automation"), isOn: $claudeAutomation)
                        .tint(palette.accentStrong)
                }
            }
            .listRowBackground(palette.cardSurface)
            .listRowSeparatorTint(palette.hairLine)

            if owned {
                Section(L10n.tr(lang, zh: "启用的客户端", en: "Enabled Providers")) {
                    Toggle("Codex", isOn: $providerCodex).tint(palette.accentStrong)
                    Toggle("Claude Code", isOn: $providerClaude).tint(palette.accentStrong)
                    Toggle(L10n.tr(lang, zh: "Antigravity（反重力）", en: "Antigravity"), isOn: $providerAntigravity).tint(palette.accentStrong)
                    Toggle("WorkBuddy", isOn: $providerWorkbuddy).tint(palette.accentStrong)
                }
                .listRowBackground(palette.cardSurface)
                .listRowSeparatorTint(palette.hairLine)

                Section {
                    Button {
                        saveSettings()
                    } label: {
                        HStack {
                            Spacer()
                            if isSavingSettings {
                                ProgressView().controlSize(.small)
                            } else {
                                Text(L10n.tr(lang, zh: "保存桌面 Agent 设置", en: "Save Settings"))
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(palette.accentStrong)
                            }
                            Spacer()
                        }
                    }
                    .disabled(isSavingSettings)
                }
                .listRowBackground(palette.cardSurface)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(palette.elevatedSurface.ignoresSafeArea())
        .navigationTitle(L10n.tr(lang, zh: "桌面 Agent 与额度", en: "Desktop Agents & Quotas"))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable {
            loadQuotas(refresh: true)
            loadSettings()
        }
        .onAppear {
            loadSettings()
            loadQuotas(refresh: false)
        }
    }

    @ViewBuilder
    private func providerQuotaCard(provider: String, quota: DesktopProviderQuota?) -> some View {
        let title: String = {
            switch provider {
            case "codex": return "Codex"
            case "claudecode": return "Claude Code"
            case "antigravity": return L10n.tr(lang, zh: "Antigravity (反重力)", en: "Antigravity")
            default: return provider
            }
        }()
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(palette.inkPrimary)
                if let membership = quota?.membership, !membership.isEmpty {
                    Text(membership)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(palette.accentStrong)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1.5)
                        .background(palette.accent.opacity(0.14), in: Capsule())
                }
                Spacer()
                Text(localizedQuotaStatus(quota))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(quota?.isUsable == true ? palette.accentStrong : palette.inkMuted)
            }

            if let quota, quota.isUsable {
                ForEach(quota.groups, id: \.id) { group in
                    VStack(alignment: .leading, spacing: 6) {
                        if quota.groups.count > 1 && !group.label.isEmpty {
                            Text(group.label)
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(palette.inkSecondary)
                        }
                        ForEach(group.windows, id: \.id) { win in
                            if let pct = win.remainingPercent?.doubleValue {
                                let clamped = max(0.0, min(100.0, pct))
                                let barColor: Color = clamped > 50 ? palette.accentStrong : (clamped > 20 ? .orange : palette.danger)
                                VStack(alignment: .leading, spacing: 3) {
                                    HStack {
                                        Text(win.title(language: lang))
                                            .font(.caption2)
                                            .foregroundStyle(palette.inkSecondary)
                                        Spacer()
                                        Text("\(Int(clamped.rounded()))%")
                                            .font(.caption.monospacedDigit().weight(.bold))
                                            .foregroundStyle(barColor)
                                    }
                                    GeometryReader { geo in
                                        ZStack(alignment: .leading) {
                                            Capsule().fill(palette.chipSurface)
                                            Capsule()
                                                .fill(barColor)
                                                .frame(width: max(4, geo.size.width * CGFloat(clamped / 100.0)))
                                        }
                                    }
                                    .frame(height: 6)

                                    if let resetsAt = win.resetsAt, !resetsAt.isEmpty {
                                        Text(L10n.tr(lang, zh: "重置：\(formatIsoShort(resetsAt))", en: "Resets: \(formatIsoShort(resetsAt))"))
                                            .font(.caption2)
                                            .foregroundStyle(palette.inkMuted)
                                    }
                                }
                            }
                        }
                    }
                }

                if let credits = quota.creditsBalance?.doubleValue, credits > 0 {
                    HStack {
                        Text(provider == "antigravity"
                             ? L10n.tr(lang, zh: "剩余 AI 点数", en: "Available AI Credits")
                             : L10n.tr(lang, zh: "剩余充值额度", en: "Remaining Credits"))
                            .font(.caption2)
                            .foregroundStyle(palette.inkSecondary)
                        Spacer()
                        Text(credits >= 1 ? "\(Int(credits)) credits" : String(format: "%.2f credits", credits))
                            .font(.caption.monospacedDigit().weight(.semibold))
                            .foregroundStyle(palette.inkPrimary)
                    }
                } else if let extra = quota.extraUsage, extra.enabled, let used = extra.used?.doubleValue {
                    HStack {
                        Text(L10n.tr(lang, zh: "用量额度", en: "Spend Limit"))
                            .font(.caption2)
                            .foregroundStyle(palette.inkSecondary)
                        Spacer()
                        let limitStr = extra.limit.map { String(format: " / %.2f", $0.doubleValue) } ?? ""
                        Text("\(extra.currency) \(String(format: "%.2f", used))\(limitStr)")
                            .font(.caption.monospacedDigit().weight(.semibold))
                            .foregroundStyle(palette.inkPrimary)
                    }
                }
            }

            // Past samples are worth seeing even when the current value cannot be read.
            SettingsAction(
                title: trendProvider == provider ? L10n.tr(lang, zh: "收起趋势", en: "Hide trend") : L10n.tr(lang, zh: "看趋势", en: "Show trend"),
                icon: "chart.xyaxis.line",
                palette: palette
            ) {
                withAnimation(.snappy) { trendProvider = trendProvider == provider ? "" : provider }
            }
            if trendProvider == provider {
                QuotaTrendSection(store: store, provider: provider)
            }
        }
    }

    private func localizedQuotaStatus(_ q: DesktopProviderQuota?) -> String {
        guard let q else { return L10n.tr(lang, zh: "读取失败", en: "Unavailable") }
        if q.status == "cached" && q.cacheReason == "rate_limited" {
            return L10n.tr(lang, zh: "缓存 · 限流", en: "Cached · Rate limited")
        }
        switch q.status {
        case "live": return L10n.tr(lang, zh: "实时", en: "Live")
        case "cached": return L10n.tr(lang, zh: "缓存", en: "Cached")
        case "signed_out": return L10n.tr(lang, zh: "未登录", en: "Signed out")
        case "not_installed": return L10n.tr(lang, zh: "未安装", en: "Not installed")
        case "offline": return L10n.tr(lang, zh: "未运行", en: "Offline")
        case "api_key": return "API Key"
        case "rate_limited": return L10n.tr(lang, zh: "查询受限", en: "Rate limited")
        default: return q.status
        }
    }

    private func formatIsoShort(_ raw: String) -> String {
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = iso.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
        guard let date else { return raw }
        let f = DateFormatter()
        f.dateFormat = "MM-dd HH:mm"
        return f.string(from: date)
    }

    private func loadQuotas(refresh: Bool) {
        guard !store.token.isEmpty else { return }
        isLoadingQuotas = true
        quotaError = nil
        _ = store.sdk.fetchDesktopAgentQuotas(token: store.token, refresh: refresh) { res in
            Task { @MainActor in
                quotaResponse = res
                isLoadingQuotas = false
            }
        } onError: { err in
            Task { @MainActor in
                quotaError = err
                isLoadingQuotas = false
            }
        }
    }

    private func loadSettings() {
        guard !store.token.isEmpty else { return }
        isLoadingSettings = true
        settingsError = nil
        _ = store.sdk.fetchDesktopAgentSettings(token: store.token) { res in
            Task { @MainActor in
                isLoadingSettings = false
                owned = res.owned
                notOwnedReason = res.reason
                if let cfg = res.settings {
                    enabled = cfg.enabled
                    allowSend = cfg.allowSend
                    autoSync = cfg.autoSync
                    claudeAutomation = cfg.claudeAutomation
                    providerCodex = cfg.providers.codex
                    providerClaude = cfg.providers.claudecode
                    providerAntigravity = cfg.providers.antigravity
                    providerWorkbuddy = cfg.providers.workbuddy
                }
            }
        } onError: { err in
            Task { @MainActor in
                isLoadingSettings = false
                settingsError = err
            }
        }
    }

    private func saveSettings() {
        guard !store.token.isEmpty else { return }
        isSavingSettings = true
        settingsError = nil
        settingsSavedMessage = nil
        let req = DesktopAgentSettingsUpdateRequest(
            enabled: KotlinBoolean(value: enabled),
            autoSync: KotlinBoolean(value: autoSync),
            syncSeconds: nil,
            recentLimit: nil,
            allowSend: KotlinBoolean(value: allowSend),
            claudeAutomation: KotlinBoolean(value: claudeAutomation),
            providers: DesktopAgentProvidersConfig(
                codex: providerCodex,
                claudecode: providerClaude,
                antigravity: providerAntigravity,
                workbuddy: providerWorkbuddy
            )
        )
        _ = store.sdk.saveDesktopAgentSettings(token: store.token, request: req) { _ in
            Task { @MainActor in
                isSavingSettings = false
                settingsSavedMessage = L10n.tr(lang, zh: "桌面 Agent 设置已保存", en: "Desktop agent settings saved")
                loadQuotas(refresh: false)
                store.loadSessions()
            }
        } onError: { err in
            Task { @MainActor in
                isSavingSettings = false
                settingsError = err
            }
        }
    }
}

// MARK: - 3. Account & Login Security

struct AccountAndSecurityDestinationView: View {
    @Bindable var store: DragonClawStore

    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var confirmPassword = ""
    @State private var isChangingPassword = false

    @State private var securityEnabled = true
    @State private var alertOnLock = true
    @State private var sessionMaxAgeHours = 168
    @State private var isLoadingSecurity = false
    @State private var isSavingSecurity = false
    @State private var locks: [AuthSecurityLockItem] = []

    @State private var users: [AuthUserSummary] = []
    @State private var isLoadingUsers = false
    @State private var showCreateUserSheet = false
    @State private var newUsername = ""
    @State private var newUserDisplayName = ""
    @State private var newUserPassword = ""
    @State private var isCreatingUser = false

    @State private var resetPasswordTarget: AuthUserSummary? = nil
    @State private var resetPasswordDraft = ""
    @State private var deleteUserTarget: AuthUserSummary? = nil

    @State private var statusBanner: String? = nil
    @State private var errorBanner: String? = nil

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    private let sessionAgeOptions: [(hours: Int, zh: String, en: String)] = [
        (24, "24 小时（1 天）", "24 hours (1 day)"),
        (72, "72 小时（3 天）", "72 hours (3 days)"),
        (168, "168 小时（7 天）", "168 hours (7 days)"),
        (336, "336 小时（14 天）", "336 hours (14 days)"),
        (720, "720 小时（30 天）", "720 hours (30 days)"),
        (2160, "2160 小时（90 天）", "2160 hours (90 days)")
    ]

    var body: some View {
        List {
            if let err = errorBanner, !err.isEmpty {
                Section {
                    Text(err)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(palette.danger)
                }
                .listRowBackground(palette.danger.opacity(0.08))
            }
            if let msg = statusBanner, !msg.isEmpty {
                Section {
                    Text(msg)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(palette.accentStrong)
                }
                .listRowBackground(palette.accent.opacity(0.10))
            }

            // Change Own Password (All Users)
            Section(L10n.tr(lang, zh: "修改我的密码", en: "Change My Password")) {
                SecureField(L10n.tr(lang, zh: "当前密码", en: "Current password"), text: $currentPassword)
                SecureField(L10n.tr(lang, zh: "新密码（至少 8 位）", en: "New password (min 8 chars)"), text: $newPassword)
                SecureField(L10n.tr(lang, zh: "确认新密码", en: "Confirm new password"), text: $confirmPassword)
                Button {
                    submitOwnPasswordChange()
                } label: {
                    HStack {
                        Spacer()
                        if isChangingPassword {
                            ProgressView().controlSize(.small)
                        } else {
                            Text(L10n.tr(lang, zh: "更新密码", en: "Update Password"))
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(palette.accentStrong)
                        }
                        Spacer()
                    }
                }
                .disabled(isChangingPassword || currentPassword.isEmpty || newPassword.count < 8 || newPassword != confirmPassword)
            }
            .listRowBackground(palette.cardSurface)
            .listRowSeparatorTint(palette.hairLine)

            if store.isSuper {
                // Login Security Policy (SuperAdmin)
                Section(L10n.tr(lang, zh: "登录安全策略（超级管理员）", en: "Login Security Policy (Super Admin)")) {
                    Toggle(L10n.tr(lang, zh: "启用防暴力破解锁定", en: "Brute-force Protection"), isOn: $securityEnabled)
                        .tint(palette.accentStrong)
                    Toggle(L10n.tr(lang, zh: "触发锁定时推送告警", en: "Alert on Lockout"), isOn: $alertOnLock)
                        .tint(palette.accentStrong)
                    Picker(L10n.tr(lang, zh: "会话有效期", en: "Session Lifetime"), selection: $sessionMaxAgeHours) {
                        ForEach(sessionAgeOptions, id: \.hours) { opt in
                            Text(L10n.tr(lang, zh: opt.zh, en: opt.en)).tag(opt.hours)
                        }
                        if !sessionAgeOptions.contains(where: { $0.hours == sessionMaxAgeHours }) {
                            Text("\(sessionMaxAgeHours)h").tag(sessionMaxAgeHours)
                        }
                    }
                    Button {
                        saveSecuritySettings()
                    } label: {
                        HStack {
                            Spacer()
                            if isSavingSecurity {
                                ProgressView().controlSize(.small)
                            } else {
                                Text(L10n.tr(lang, zh: "保存安全策略", en: "Save Security Policy"))
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(palette.accentStrong)
                            }
                            Spacer()
                        }
                    }
                    .disabled(isSavingSecurity)
                }
                .listRowBackground(palette.cardSurface)
                .listRowSeparatorTint(palette.hairLine)

                // Active Security Locks (SuperAdmin)
                Section(L10n.tr(lang, zh: "当前登录锁定 (\(locks.count))", en: "Active Lockouts (\(locks.count))")) {
                    if locks.isEmpty {
                        Text(L10n.tr(lang, zh: "当前没有被锁定的账号或 IP", en: "No active account or IP lockouts"))
                            .font(.caption)
                            .foregroundStyle(palette.inkMuted)
                    } else {
                        ForEach(locks, id: \.lock_key) { lock in
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(lock.username ?? lock.ip ?? lock.lock_key)
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(palette.inkPrimary)
                                    Text("\(lock.lock_type) · \(L10n.tr(lang, zh: "失败 \(lock.fail_count) 次 · 剩余 \(lock.retry_after_seconds)s", en: "\(lock.fail_count) fails · \(lock.retry_after_seconds)s left"))")
                                        .font(.caption2)
                                        .foregroundStyle(palette.inkMuted)
                                }
                                Spacer()
                                Button {
                                    unlockKey(lock.lock_key)
                                } label: {
                                    Text(L10n.tr(lang, zh: "解锁", en: "Unlock"))
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 5)
                                        .background(palette.accentStrong, in: Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .listRowBackground(palette.cardSurface)
                .listRowSeparatorTint(palette.hairLine)

                // Account Management (SuperAdmin)
                Section {
                    if isLoadingUsers && users.isEmpty {
                        HStack {
                            Spacer()
                            ProgressView()
                            Spacer()
                        }
                    } else {
                        ForEach(users, id: \.username) { user in
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 6) {
                                        Text(user.username)
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(palette.inkPrimary)
                                        if user.isSuper {
                                            Text(L10n.tr(lang, zh: "超管", en: "Super"))
                                                .font(.caption2.weight(.bold))
                                                .foregroundStyle(palette.accentStrong)
                                                .padding(.horizontal, 6)
                                                .padding(.vertical, 1)
                                                .background(palette.accent.opacity(0.14), in: Capsule())
                                        } else {
                                            Text(user.role)
                                                .font(.caption2)
                                                .foregroundStyle(palette.inkMuted)
                                                .padding(.horizontal, 6)
                                                .padding(.vertical, 1)
                                                .background(palette.chipSurface, in: Capsule())
                                        }
                                    }
                                    if !user.displayName.isEmpty || !user.teamName.isEmpty {
                                        Text([user.displayName, user.teamName].filter { !$0.isEmpty }.joined(separator: " · "))
                                            .font(.caption2)
                                            .foregroundStyle(palette.inkMuted)
                                    }
                                }
                                Spacer()
                                if !user.isSuper {
                                    Menu {
                                        Button {
                                            resetPasswordTarget = user
                                            resetPasswordDraft = ""
                                        } label: {
                                            Label(L10n.tr(lang, zh: "重置密码", en: "Reset Password"), systemImage: "key")
                                        }
                                        Button(role: .destructive) {
                                            deleteUserTarget = user
                                        } label: {
                                            Label(L10n.tr(lang, zh: "删除账号", en: "Delete User"), systemImage: "trash")
                                        }
                                    } label: {
                                        Image(systemName: "ellipsis.circle")
                                            .font(.body)
                                            .foregroundStyle(palette.inkMuted)
                                    }
                                }
                            }
                        }
                    }
                } header: {
                    HStack {
                        Text(L10n.tr(lang, zh: "平台账号管理 (\(users.count))", en: "Users (\(users.count))"))
                        Spacer()
                        Button {
                            newUsername = ""
                            newUserDisplayName = ""
                            newUserPassword = ""
                            showCreateUserSheet = true
                        } label: {
                            Label(L10n.tr(lang, zh: "新增", en: "Add"), systemImage: "person.badge.plus")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(palette.accentStrong)
                        }
                    }
                }
                .listRowBackground(palette.cardSurface)
                .listRowSeparatorTint(palette.hairLine)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(palette.elevatedSurface.ignoresSafeArea())
        .navigationTitle(L10n.tr(lang, zh: "账号与登录安全", en: "Account & Security"))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { loadSuperAdminDataIfNeeded() }
        .onAppear { loadSuperAdminDataIfNeeded() }
        .sheet(isPresented: $showCreateUserSheet) {
            NavigationStack {
                Form {
                    Section(L10n.tr(lang, zh: "新建平台账号", en: "Create Account")) {
                        TextField(L10n.tr(lang, zh: "用户名（字母/数字）", en: "Username"), text: $newUsername)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        TextField(L10n.tr(lang, zh: "显示名称（可选）", en: "Display name (optional)"), text: $newUserDisplayName)
                        SecureField(L10n.tr(lang, zh: "初始密码（至少 8 位）", en: "Password (min 8 chars)"), text: $newUserPassword)
                    }
                }
                .navigationTitle(L10n.tr(lang, zh: "新增账号", en: "New User"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(L10n.tr(lang, zh: "取消", en: "Cancel")) { showCreateUserSheet = false }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(L10n.tr(lang, zh: "创建", en: "Create")) {
                            submitCreateUser()
                        }
                        .disabled(isCreatingUser || newUsername.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || newUserPassword.count < 8)
                    }
                }
            }
            .presentationDetents([.medium])
        }
        .alert(
            L10n.tr(lang, zh: "重置账号密码", en: "Reset Password"),
            isPresented: Binding(
                get: { resetPasswordTarget != nil },
                set: { if !$0 { resetPasswordTarget = nil } }
            )
        ) {
            SecureField(L10n.tr(lang, zh: "新密码（至少 8 位）", en: "New password (min 8 chars)"), text: $resetPasswordDraft)
            Button(L10n.tr(lang, zh: "取消", en: "Cancel"), role: .cancel) { resetPasswordTarget = nil }
            Button(L10n.tr(lang, zh: "确认重置", en: "Reset")) {
                if let target = resetPasswordTarget, resetPasswordDraft.count >= 8 {
                    submitResetUserPassword(username: target.username, password: resetPasswordDraft)
                }
                resetPasswordTarget = nil
            }
        } message: {
            Text(L10n.tr(lang, zh: "将为账号 \(resetPasswordTarget?.username ?? "") 设置新密码并注销其旧会话。", en: "Set a new password for \(resetPasswordTarget?.username ?? "")."))
        }
        .alert(
            L10n.tr(lang, zh: "删除账号", en: "Delete Account"),
            isPresented: Binding(
                get: { deleteUserTarget != nil },
                set: { if !$0 { deleteUserTarget = nil } }
            )
        ) {
            Button(L10n.tr(lang, zh: "取消", en: "Cancel"), role: .cancel) { deleteUserTarget = nil }
            Button(L10n.tr(lang, zh: "确认删除", en: "Delete"), role: .destructive) {
                if let target = deleteUserTarget {
                    submitDeleteUser(username: target.username)
                }
                deleteUserTarget = nil
            }
        } message: {
            Text(L10n.tr(lang, zh: "确定要删除账号 \(deleteUserTarget?.username ?? "") 吗？", en: "Delete account \(deleteUserTarget?.username ?? "")?"))
        }
    }

    private func submitOwnPasswordChange() {
        guard !store.token.isEmpty else { return }
        isChangingPassword = true
        errorBanner = nil
        statusBanner = nil
        _ = store.sdk.changeOwnPassword(
            token: store.token,
            currentPassword: currentPassword,
            newPassword: newPassword
        ) { _ in
            Task { @MainActor in
                isChangingPassword = false
                currentPassword = ""
                newPassword = ""
                confirmPassword = ""
                statusBanner = L10n.tr(lang, zh: "密码修改成功（已同步更新本机记住的密码）", en: "Password updated successfully")
            }
        } onError: { err in
            Task { @MainActor in
                isChangingPassword = false
                errorBanner = err
            }
        }
    }

    private func loadSuperAdminDataIfNeeded() {
        guard store.isSuper, !store.token.isEmpty else { return }
        isLoadingSecurity = true
        isLoadingUsers = true
        _ = store.sdk.fetchAuthSecuritySettings(token: store.token) { cfg in
            Task { @MainActor in
                isLoadingSecurity = false
                securityEnabled = cfg.enabled
                alertOnLock = cfg.alertOnLock
                sessionMaxAgeHours = Int(cfg.sessionMaxAgeHours)
            }
        } onError: { err in
            Task { @MainActor in
                isLoadingSecurity = false
                errorBanner = err
            }
        }
        _ = store.sdk.fetchAuthSecurityLocks(token: store.token) { items in
            Task { @MainActor in locks = items }
        } onError: { _ in }
        _ = store.sdk.fetchAuthUsers(token: store.token) { list in
            Task { @MainActor in
                isLoadingUsers = false
                users = list
            }
        } onError: { err in
            Task { @MainActor in
                isLoadingUsers = false
                errorBanner = err
            }
        }
    }

    private func saveSecuritySettings() {
        guard !store.token.isEmpty else { return }
        isSavingSecurity = true
        errorBanner = nil
        statusBanner = nil
        let req = AuthSecuritySettingsUpdateRequest(
            enabled: KotlinBoolean(value: securityEnabled),
            sessionMaxAgeHours: KotlinInt(int: Int32(sessionMaxAgeHours)),
            alertOnLock: KotlinBoolean(value: alertOnLock)
        )
        _ = store.sdk.saveAuthSecuritySettings(token: store.token, request: req) { cfg in
            Task { @MainActor in
                isSavingSecurity = false
                securityEnabled = cfg.enabled
                alertOnLock = cfg.alertOnLock
                sessionMaxAgeHours = Int(cfg.sessionMaxAgeHours)
                statusBanner = L10n.tr(lang, zh: "登录安全策略已保存", en: "Security policy saved")
            }
        } onError: { err in
            Task { @MainActor in
                isSavingSecurity = false
                errorBanner = err
            }
        }
    }

    private func unlockKey(_ key: String) {
        errorBanner = nil
        _ = store.sdk.unlockAuthSecurityLock(token: store.token, lockKey: key) { _ in
            Task { @MainActor in
                locks.removeAll { $0.lock_key == key }
                statusBanner = L10n.tr(lang, zh: "已解除锁定", en: "Lockout removed")
            }
        } onError: { err in
            Task { @MainActor in errorBanner = err }
        }
    }

    private func submitCreateUser() {
        isCreatingUser = true
        errorBanner = nil
        let uname = newUsername.trimmingCharacters(in: .whitespacesAndNewlines)
        let dname = newUserDisplayName.trimmingCharacters(in: .whitespacesAndNewlines)
        _ = store.sdk.createAuthUser(
            token: store.token,
            username: uname,
            password: newUserPassword,
            displayName: dname.isEmpty ? nil : dname
        ) { _ in
            Task { @MainActor in
                isCreatingUser = false
                showCreateUserSheet = false
                statusBanner = L10n.tr(lang, zh: "账号 \(uname) 创建成功", en: "Created user \(uname)")
                loadSuperAdminDataIfNeeded()
            }
        } onError: { err in
            Task { @MainActor in
                isCreatingUser = false
                errorBanner = err
            }
        }
    }

    private func submitResetUserPassword(username: String, password: String) {
        errorBanner = nil
        _ = store.sdk.resetAuthUserPassword(token: store.token, username: username, password: password) { _ in
            Task { @MainActor in
                statusBanner = L10n.tr(lang, zh: "已重置 \(username) 的密码", en: "Password reset for \(username)")
            }
        } onError: { err in
            Task { @MainActor in errorBanner = err }
        }
    }

    private func submitDeleteUser(username: String) {
        errorBanner = nil
        _ = store.sdk.deleteAuthUser(token: store.token, username: username, purge: false) { _ in
            Task { @MainActor in
                users.removeAll { $0.username == username }
                statusBanner = L10n.tr(lang, zh: "已删除账号 \(username)", en: "Deleted user \(username)")
            }
        } onError: { err in
            Task { @MainActor in errorBanner = err }
        }
    }
}
