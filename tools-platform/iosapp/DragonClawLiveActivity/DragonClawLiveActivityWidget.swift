import ActivityKit
import SwiftUI
import WidgetKit

@main
struct DragonClawLiveActivityBundle: WidgetBundle {
    var body: some Widget {
        DragonClawChatLiveActivity()
    }
}

private typealias Phase = DragonClawActivityAttributes.Phase
private typealias State = DragonClawActivityAttributes.ContentState

private let accent = Color(red: 0.24, green: 0.62, blue: 0.58)

private func tr(_ language: String, _ zh: String, _ en: String) -> String {
    language == "en" ? en : zh
}

private func phaseLabel(_ phase: Phase, _ language: String) -> String {
    switch phase {
    case .running: return tr(language, "进行中", "Working")
    case .done: return tr(language, "已完成", "Done")
    case .failed: return tr(language, "出错了", "Failed")
    case .stopped: return tr(language, "已停止", "Stopped")
    case .background: return tr(language, "回到 App 查看", "Open to see result")
    }
}

private func phaseColor(_ phase: Phase) -> Color {
    switch phase {
    case .running: return accent
    case .done: return .green
    case .failed: return .red
    case .stopped, .background: return .orange
    }
}

private func phaseSymbol(_ phase: Phase) -> String {
    switch phase {
    case .running: return "ellipsis"
    case .done: return "checkmark.circle.fill"
    case .failed: return "xmark.circle.fill"
    case .stopped: return "stop.circle.fill"
    case .background: return "arrow.up.forward.app.fill"
    }
}

/// 运行中显示自动走动的计时；结束后显示状态图标。
private struct ElapsedOrStatus: View {
    let state: State
    var compact: Bool = false

    var body: some View {
        if state.phase == .running {
            Text(timerInterval: state.startedAt...Date.distantFuture, countsDown: false)
                .monospacedDigit()
                .font(compact ? .caption2.weight(.semibold) : .callout.weight(.semibold))
                .foregroundStyle(accent)
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: compact ? 44 : 64, alignment: .trailing)
        } else {
            Image(systemName: phaseSymbol(state.phase))
                .font(compact ? .caption.weight(.bold) : .title3.weight(.bold))
                .foregroundStyle(phaseColor(state.phase))
        }
    }
}

private struct Mascot: View {
    var size: CGFloat

    var body: some View {
        Image("LiveActivityMascot")
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
    }
}

private struct StepsLine: View {
    let state: State
    let language: String

    var body: some View {
        HStack(spacing: 6) {
            Text(phaseLabel(state.phase, language))
                .foregroundStyle(phaseColor(state.phase))
            if state.steps > 0 {
                Text(tr(language, "· 已调用 \(state.steps) 个工具", "· \(state.steps) tool calls"))
                    .foregroundStyle(.secondary)
            }
        }
        .font(.caption2.weight(.medium))
        .lineLimit(1)
    }
}

struct DragonClawChatLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: DragonClawActivityAttributes.self) { context in
            // 锁屏 / 通知中心
            HStack(alignment: .center, spacing: 12) {
                Mascot(size: 40)
                VStack(alignment: .leading, spacing: 3) {
                    Text(context.attributes.title)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                    Text(context.state.detail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                    StepsLine(state: context.state, language: context.attributes.language)
                }
                Spacer(minLength: 8)
                ElapsedOrStatus(state: context.state)
            }
            .padding(14)
            .activityBackgroundTint(Color.black.opacity(0.55))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Mascot(size: 34)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    ElapsedOrStatus(state: context.state)
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(context.attributes.title)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(context.state.detail)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                        StepsLine(state: context.state, language: context.attributes.language)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                Mascot(size: 22)
            } compactTrailing: {
                ElapsedOrStatus(state: context.state, compact: true)
            } minimal: {
                if context.state.phase == .running {
                    Mascot(size: 20)
                } else {
                    Image(systemName: phaseSymbol(context.state.phase))
                        .foregroundStyle(phaseColor(context.state.phase))
                }
            }
            .keylineTint(accent)
        }
    }
}
