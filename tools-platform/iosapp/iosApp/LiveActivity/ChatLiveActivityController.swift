import ActivityKit
import Foundation

/// 普通 AI 对话的实时活动（灵动岛 + 锁屏）。只在 App 本地更新：
/// App 在前台或后台宽限期内实时刷新；被系统挂起后停在最后状态，计时器由系统继续走，
/// 回到 App 后再更新为最终结果。
@MainActor
final class ChatLiveActivityController {
    typealias Attributes = DragonClawActivityAttributes
    typealias State = DragonClawActivityAttributes.ContentState

    private var activity: Activity<Attributes>?
    private var state: State?
    private var pendingPush: Task<Void, Never>?
    private var lastPushAt = Date.distantPast
    private let minPushInterval: TimeInterval = 1.0

    var isActive: Bool { activity != nil }

    /// 上次进程留下的实时活动（App 被杀、崩溃）不会自动消失，启动时清掉。
    func endStaleActivities() {
        for stale in Activity<Attributes>.activities where stale.id != activity?.id {
            Task { await stale.end(nil, dismissalPolicy: .immediate) }
        }
    }

    func start(title: String, language: String, detail: String) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        cancel()
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let shortTitle = trimmed.count > 40 ? String(trimmed.prefix(40)) + "…" : trimmed
        let attributes = Attributes(
            title: shortTitle.isEmpty ? "Dragon Claw" : shortTitle,
            language: language == "en" ? "en" : "zh"
        )
        let initial = State(phase: .running, detail: detail, steps: 0, startedAt: Date(), endedAt: nil)
        do {
            activity = try Activity.request(
                attributes: attributes,
                content: ActivityContent(state: initial, staleDate: nil),
                pushType: nil
            )
            state = initial
            lastPushAt = Date()
        } catch {
            activity = nil
            state = nil
        }
    }

    /// 运行中的进度变化，按 1 秒节流后推给系统。
    func update(detail: String, steps: Int) {
        guard activity != nil, var next = state, next.phase == .running else { return }
        let cleanDetail = detail.trimmingCharacters(in: .whitespacesAndNewlines)
        if !cleanDetail.isEmpty { next.detail = cleanDetail }
        next.steps = steps
        guard next != state else { return }
        state = next
        schedulePush()
    }

    func finish(_ phase: Attributes.Phase, detail: String) {
        guard let current = activity, var final = state else { return }
        pendingPush?.cancel()
        pendingPush = nil
        final.phase = phase
        final.detail = detail
        final.endedAt = Date()
        activity = nil
        state = nil
        let linger: TimeInterval = phase == .done ? 120 : 300
        Task {
            await current.end(
                ActivityContent(state: final, staleDate: nil),
                dismissalPolicy: .after(Date().addingTimeInterval(linger))
            )
        }
    }

    /// 本轮没有真正开始（例如排队）或退出登录：直接移除。
    func cancel() {
        pendingPush?.cancel()
        pendingPush = nil
        guard let current = activity else { return }
        activity = nil
        state = nil
        Task { await current.end(nil, dismissalPolicy: .immediate) }
    }

    private func schedulePush() {
        guard pendingPush == nil else { return }
        let wait = max(0, minPushInterval - Date().timeIntervalSince(lastPushAt))
        pendingPush = Task { [weak self] in
            if wait > 0 {
                try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
            }
            guard !Task.isCancelled else { return }
            await self?.pushNow()
        }
    }

    private func pushNow() async {
        pendingPush = nil
        guard let current = activity, let latest = state else { return }
        lastPushAt = Date()
        await current.update(ActivityContent(state: latest, staleDate: nil))
    }
}
