import SwiftUI

/// Visual tokens matching tools-platform Web Homepage v2 (light-first + crisp dark mode) paired with iOS 26 Liquid Glass.
struct DragonClawPalette {
    let isDark: Bool

    var background: Color { isDark ? Color(hex: 0x0F1115) : Color(hex: 0xFFFFFF) }
    var elevatedSurface: Color { isDark ? Color(hex: 0x15181D) : Color(hex: 0xF7F7F8) }
    var cardSurface: Color { isDark ? Color(hex: 0x1B1F26) : Color(hex: 0xFFFFFF) }
    var chipSurface: Color { isDark ? Color(hex: 0x1E232B) : Color(hex: 0xF2F2F4) }
    var userBubble: Color { isDark ? Color(hex: 0x1F2937) : Color(hex: 0xEFF7F4) }
    var hairLine: Color { isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.08) }

    var inkPrimary: Color { isDark ? Color(hex: 0xE6E8EB) : Color(hex: 0x1F2328) }
    var inkSecondary: Color { isDark ? Color(hex: 0xB3B9C2) : Color(hex: 0x4B5563) }
    var inkMuted: Color { isDark ? Color(hex: 0x8D96A3) : Color(hex: 0x69717D) }

    var accent: Color { isDark ? Color(hex: 0x3ECF9E) : Color(hex: 0x10A37F) }
    var accentStrong: Color { isDark ? Color(hex: 0x10A37F) : Color(hex: 0x087F62) }
    var danger: Color { Color(hex: 0xEF4444) }
    var warning: Color { Color(hex: 0xF59E0B) }
    var info: Color { Color(hex: 0x3B82F6) }

    var ambientGlowPrimary: Color {
        accent.opacity(isDark ? 0.16 : 0.10)
    }

    var ambientGlowSecondary: Color {
        Color(hex: isDark ? 0x1E3A8A : 0x06B6D4).opacity(isDark ? 0.14 : 0.08)
    }

    static func current(_ colorScheme: ColorScheme) -> DragonClawPalette {
        DragonClawPalette(isDark: colorScheme == .dark)
    }
}

extension Color {
    init(hex: UInt32, alpha: Double = 1.0) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(.sRGB, red: r, green: g, blue: b, opacity: alpha)
    }
}

enum L10n {
    static func tr(_ language: String, zh: String, en: String) -> String {
        language == "en" ? en : zh
    }
}

enum RelativeTimeFormatter {
    private static let isoFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let isoStandard: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    private static let sqliteUtc: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return f
    }()

    static func currentIsoTimestamp() -> String {
        isoStandard.string(from: Date())
    }

    static func parseDate(_ raw: String?, epochMs: Int64 = 0) -> Date? {
        if let raw {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                if let numeric = Double(trimmed), numeric > 0 {
                    let secs = numeric > 1_000_000_000_000 ? (numeric / 1000.0) : numeric
                    return Date(timeIntervalSince1970: secs)
                }
                if let d = isoFractional.date(from: trimmed) { return d }
                if let d = isoStandard.date(from: trimmed) { return d }
                if let d = sqliteUtc.date(from: trimmed) { return d }
            }
        }
        if epochMs > 0 {
            let secs = epochMs > 1_000_000_000_000 ? (Double(epochMs) / 1000.0) : Double(epochMs)
            return Date(timeIntervalSince1970: secs)
        }
        return nil
    }

    static func formatMessageTime(_ raw: String?, language: String, now: Date = Date()) -> String {
        guard let date = parseDate(raw) else { return "" }
        let sec = max(0, Int(now.timeIntervalSince(date)))
        let en = language == "en"
        if sec < 60 { return en ? "just now" : "刚刚" }
        let min = sec / 60
        if min < 60 { return en ? "\(min)m ago" : "\(min)分钟前" }
        let hr = min / 60
        if hr < 24 { return en ? "\(hr)h ago" : "\(hr)小时前" }
        let day = hr / 24
        if day < 30 { return en ? "\(day)d ago" : "\(day)天前" }
        if day < 365 {
            let mo = max(1, day / 30)
            return en ? "\(mo)mo ago" : "\(mo)个月前"
        }
        let yr = max(1, day / 365)
        return en ? "\(yr)y ago" : "\(yr)年前"
    }

    static func formatCompactSidebarTime(_ raw: String?, epochMs: Int64 = 0, language: String, now: Date = Date()) -> String {
        guard let date = parseDate(raw, epochMs: epochMs) else { return "" }
        let sec = max(0, Int(now.timeIntervalSince(date)))
        let en = language == "en"
        if sec < 60 { return en ? "now" : "刚刚" }
        let min = sec / 60
        if min < 60 { return "\(min)m" }
        let hr = min / 60
        if hr < 24 { return "\(hr)h" }
        let day = hr / 24
        if day < 30 { return "\(day)d" }
        if day < 365 { return "\(max(1, day / 30))mo" }
        return "\(max(1, day / 365))y"
    }
}

struct RelativeMessageTimeText: View {
    let rawTimestamp: String?
    let language: String
    let color: Color

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let text = RelativeTimeFormatter.formatMessageTime(rawTimestamp, language: language, now: context.date)
            if !text.isEmpty {
                Text(text)
                    .font(.system(size: 11.5))
                    .foregroundStyle(color)
                    .lineLimit(1)
            }
        }
    }
}

struct CompactSidebarTimeText: View {
    let rawTimestamp: String?
    let epochMs: Int64
    let language: String
    let color: Color

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let text = RelativeTimeFormatter.formatCompactSidebarTime(rawTimestamp, epochMs: epochMs, language: language, now: context.date)
            if !text.isEmpty {
                Text(text)
                    .font(.system(size: 11))
                    .monospacedDigit()
                    .foregroundStyle(color)
                    .lineLimit(1)
                    .fixedSize()
            }
        }
    }
}
