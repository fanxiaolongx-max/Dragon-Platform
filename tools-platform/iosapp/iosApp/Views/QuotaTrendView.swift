import Charts
import SwiftUI
import shared

/// Remaining quota of one desktop agent over time. One pool at a time, so the line needs no legend.
struct QuotaTrendSection: View {
    let store: DragonClawStore
    let provider: String

    @State private var days = 1
    @State private var history: QuotaHistoryResponse?
    @State private var error = ""
    @State private var selected = ""

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            WrapLayout(spacing: 7) {
                chip(L10n.tr(lang, zh: "24 小时", en: "24 hours"), days == 1) { days = 1 }
                chip(L10n.tr(lang, zh: "7 天", en: "7 days"), days == 7) { days = 7 }
                chip(L10n.tr(lang, zh: "30 天", en: "30 days"), days == 30) { days = 30 }
            }
            let series = history?.series ?? []
            let current = series.first { $0.key == selected } ?? series.first
            if !error.isEmpty {
                SettingsNotice(text: error, isError: true, palette: palette)
            } else if history == nil {
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 18)
            } else if let history, let current {
                if series.count > 1 {
                    WrapLayout(spacing: 7) {
                        ForEach(series, id: \.key) { item in
                            chip(QuotaTrend.shared.label(provider: provider, series: item, language: lang), item.key == current.key) { selected = item.key }
                        }
                    }
                }
                QuotaTrendChart(
                    segments: QuotaTrend.shared.segments(series: current, from: history.from, to: history.to, step: history.step),
                    from: history.from,
                    to: history.to,
                    name: QuotaTrend.shared.label(provider: provider, series: current, language: lang),
                    palette: palette,
                    lang: lang
                )
                .id("\(current.key)-\(history.from)")
            } else {
                SettingsHint(L10n.tr(lang, zh: "这段时间还没有记录。电脑上的 Dragon Claw 每次读取额度都会记一笔。", en: "Nothing recorded in this period yet. Dragon Claw saves a sample each time it reads the quota."), palette)
            }
        }
        .task(id: days) {
            error = ""
            do {
                history = try await sdkCall { store.sdk.fetchDesktopQuotaHistory(token: store.token, provider: provider, days: Int32(days), onSuccess: $0, onError: $1) }
            } catch let failure {
                error = failure.localizedDescription
            }
        }
    }

    private func chip(_ title: String, _ on: Bool, _ action: @escaping () -> Void) -> some View {
        SettingsChip(title: title, selected: on, palette: palette, action: action)
    }
}

private struct QuotaTrendChart: View {
    let segments: [TrendSegment]
    let from: Int64
    let to: Int64
    let name: String
    let palette: DragonClawPalette
    let lang: String

    @State private var touchedDate: Date?

    private static func date(_ milliseconds: Int64) -> Date { Date(timeIntervalSince1970: TimeInterval(milliseconds) / 1000) }

    private func time(_ milliseconds: Int64, _ pattern: String) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = pattern
        return formatter.string(from: Self.date(milliseconds))
    }

    private var touched: QuotaTrendPoint? {
        guard let touchedDate, to > from else { return nil }
        let x = (touchedDate.timeIntervalSince1970 * 1000 - Double(from)) / Double(to - from)
        return QuotaTrend.shared.nearest(segments: segments, x: x)
    }

    private func readout(_ point: QuotaTrendPoint?) -> String {
        guard let point else { return L10n.tr(lang, zh: "没有可画的记录", en: "Nothing to draw") }
        let left = Int(point.remaining.rounded())
        // An old sample is not "now": the computer may have been off since.
        if touched != nil || Date().timeIntervalSince(Self.date(point.at)) > 30 * 60 {
            let at = time(point.at, "MM-dd HH:mm")
            return L10n.tr(lang, zh: "\(at) 剩 \(left)%", en: "\(at): \(left)% left")
        }
        return L10n.tr(lang, zh: "现在剩 \(left)%", en: "\(left)% left now")
    }

    var body: some View {
        let point = touched ?? segments.last?.end
        VStack(alignment: .leading, spacing: 8) {
            Text(readout(point))
                .font(.footnote.weight(.semibold).monospacedDigit())
                .foregroundStyle(palette.inkPrimary)
            Chart {
                ForEach(Array(segments.enumerated()), id: \.offset) { index, segment in
                    let points = segment.points
                    ForEach(points, id: \.at) { item in
                        AreaMark(x: .value("time", Self.date(item.at)), y: .value("left", item.remaining), series: .value("part", index), stacking: .unstacked)
                            .foregroundStyle(palette.accentStrong.opacity(0.1))
                        LineMark(x: .value("time", Self.date(item.at)), y: .value("left", item.remaining), series: .value("part", index))
                            .foregroundStyle(palette.accentStrong)
                            .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                    }
                    .interpolationMethod(.monotone)
                    // A single sample has no line; show it as a dot.
                    if points.count == 1 {
                        PointMark(x: .value("time", Self.date(segment.start.at)), y: .value("left", segment.start.remaining))
                            .foregroundStyle(palette.accentStrong)
                            .symbolSize(20)
                    }
                }
                if let point {
                    if touched != nil {
                        RuleMark(x: .value("time", Self.date(point.at)))
                            .foregroundStyle(palette.inkMuted.opacity(0.5))
                            .lineStyle(StrokeStyle(lineWidth: 1))
                    }
                    PointMark(x: .value("time", Self.date(point.at)), y: .value("left", point.remaining))
                        .symbol {
                            Circle()
                                .fill(palette.accentStrong)
                                .frame(width: 8, height: 8)
                                .padding(2)
                                .background(palette.cardSurface, in: Circle())
                        }
                }
            }
            .chartLegend(.hidden)
            .chartXScale(domain: Self.date(from)...Self.date(to))
            .chartYScale(domain: 0...100)
            .chartXSelection(value: $touchedDate)
            .chartYAxis {
                AxisMarks(position: .leading, values: [0, 50, 100]) { value in
                    AxisGridLine().foregroundStyle(palette.hairLine)
                    AxisValueLabel {
                        if let level = value.as(Int.self) { Text("\(level)%").font(.caption2).foregroundStyle(palette.inkMuted) }
                    }
                }
            }
            .chartXAxis(.hidden)
            .frame(height: 140)
            .accessibilityLabel("\(name). \(readout(point))")
            HStack {
                let pattern = to - from > 86_400_000 ? "MM-dd" : "HH:mm"
                Text(time(from, pattern))
                Spacer()
                Text(time((from + to) / 2, pattern))
                Spacer()
                Text(time(to, pattern))
            }
            .font(.caption2.monospacedDigit())
            .foregroundStyle(palette.inkMuted)
            .padding(.leading, 34)
        }
    }
}
