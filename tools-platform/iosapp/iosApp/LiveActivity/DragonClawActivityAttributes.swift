import ActivityKit
import Foundation

/// 灵动岛 / 锁屏实时活动的数据结构，主 App 与 DragonClawLiveActivity 扩展共用。
/// 扩展不能链接 shared 框架，这里只能用系统类型。
struct DragonClawActivityAttributes: ActivityAttributes {
    enum Phase: String, Codable, Hashable {
        case running
        case done
        case failed
        case stopped
        /// App 进入后台后连接被系统挂起，结果需要回到 App 查看。
        case background
    }

    struct ContentState: Codable, Hashable {
        var phase: Phase
        /// 已本地化的一行进度说明，例如“正在调用 read_file...”。
        var detail: String
        /// 本轮已调用的工具数。
        var steps: Int
        var startedAt: Date
        var endedAt: Date?
    }

    /// 会话标题（或用户问题的开头）。
    var title: String
    /// "zh" 或 "en"，扩展据此显示固定文案。
    var language: String
}
