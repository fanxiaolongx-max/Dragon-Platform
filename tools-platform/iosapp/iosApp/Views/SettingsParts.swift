import SwiftUI
import UIKit
import UniformTypeIdentifiers
import shared

// Building blocks shared by the settings pages, so they all look and behave the same.

/// What the server said when a call failed, already worded for the user.
struct SdkFailure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// Turns the two callbacks of the shared SDK into one `try await`.
@MainActor
func sdkCall<Value>(
    _ start: (_ onSuccess: @escaping (Value) -> Void, _ onError: @escaping (String) -> Void) -> TaskHandle
) async throws -> Value {
    try await withCheckedThrowingContinuation { continuation in
        _ = start({ continuation.resume(returning: $0) }, { continuation.resume(throwing: SdkFailure(message: $0)) })
    }
}

/// The same for calls that answer with nothing.
@MainActor
func sdkRun(
    _ start: (_ onSuccess: @escaping () -> Void, _ onError: @escaping (String) -> Void) -> TaskHandle
) async throws {
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
        _ = start({ continuation.resume() }, { continuation.resume(throwing: SdkFailure(message: $0)) })
    }
}

extension View {
    func settingsPage(_ title: String, _ palette: DragonClawPalette) -> some View {
        background(palette.elevatedSurface.ignoresSafeArea())
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
    }

    func settingsList(_ palette: DragonClawPalette) -> some View {
        listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(palette.elevatedSurface)
    }

    func settingsRows(_ palette: DragonClawPalette) -> some View {
        listRowBackground(palette.cardSurface).listRowSeparatorTint(palette.hairLine)
    }
}

/// Result of the last action. Pinned above the list, so it is seen wherever the list is scrolled to.
struct SettingsNotice: View {
    let text: String
    var isError = false
    let palette: DragonClawPalette

    var body: some View {
        if !text.isEmpty {
            Text(text)
                .font(.footnote)
                .foregroundStyle(isError ? palette.danger : palette.accentStrong)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background((isError ? palette.danger : palette.accent).opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
        }
    }
}

struct SettingsHint: View {
    let text: String
    let palette: DragonClawPalette

    init(_ text: String, _ palette: DragonClawPalette) {
        self.text = text
        self.palette = palette
    }

    var body: some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(palette.inkMuted)
            .fixedSize(horizontal: false, vertical: true)
    }
}

struct SettingsLoadingRow: View {
    var body: some View {
        ProgressView()
            .frame(maxWidth: .infinity)
            .padding(.vertical, 18)
            .listRowBackground(Color.clear)
    }
}

struct SettingsPill: View {
    let text: String
    let color: Color

    init(_ text: String, _ color: Color) {
        self.text = text
        self.color = color
    }

    var body: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(color)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 7)
            .padding(.vertical, 2.5)
            .background(color.opacity(0.13), in: Capsule())
    }
}

struct SettingsAction: View {
    let title: String
    var icon: String?
    var busy = false
    var danger = false
    var primary = false
    let palette: DragonClawPalette
    let action: () -> Void

    @Environment(\.isEnabled) private var isEnabled

    private var ink: Color { primary ? .white : (danger ? palette.danger : palette.accentStrong) }
    private var fill: Color {
        primary ? palette.accentStrong : (danger ? palette.danger.opacity(0.1) : palette.accent.opacity(0.13))
    }

    var body: some View {
        // A busy button keeps its colour; one that cannot be used turns grey.
        let usable = isEnabled || busy
        Button(action: action) {
            HStack(spacing: 5) {
                if busy {
                    ProgressView().controlSize(.mini).tint(ink)
                } else if let icon {
                    Image(systemName: icon)
                }
                Text(title)
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(usable ? ink : palette.inkMuted)
            .padding(.horizontal, 13)
            .padding(.vertical, 8)
            .background(usable ? fill : palette.chipSurface, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(busy)
    }
}

struct SettingsChip: View {
    let title: String
    let selected: Bool
    let palette: DragonClawPalette
    let action: () -> Void

    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.caption.weight(.medium))
                .foregroundStyle(selected ? .white : (isEnabled ? palette.inkSecondary : palette.inkMuted.opacity(0.6)))
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(selected ? palette.accentStrong : palette.chipSurface, in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// Everything that is rarely used stays on the web; this opens the right page there, already signed in.
struct SettingsWebLink: View {
    let title: String
    let palette: DragonClawPalette
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack {
                Text(title).font(.subheadline)
                Spacer(minLength: 8)
                Image(systemName: "arrow.up.right.square").font(.footnote)
            }
            .foregroundStyle(palette.accentStrong)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct SettingsSearchField: View {
    @Binding var text: String
    let prompt: String
    let palette: DragonClawPalette

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(palette.inkMuted)
            TextField(prompt, text: $text)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(palette.inkMuted) }
                    .buttonStyle(.plain)
            }
        }
        .font(.subheadline)
    }
}

/// A short form in its own sheet. It stays open and shows the reason when saving fails.
struct SettingsForm<Content: View>: View {
    let title: String
    let confirm: String
    let ready: Bool
    let store: DragonClawStore
    var busyHint = ""
    let save: () async throws -> Void
    @ViewBuilder let content: Content

    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var error = ""

    var body: some View {
        let palette = store.palette
        NavigationStack {
            Form {
                Group {
                    content
                    if busy && !busyHint.isEmpty { SettingsHint(busyHint, palette) }
                    if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(palette.danger) }
                }
                .settingsRows(palette)
            }
            .scrollContentBackground(.hidden)
            .background(palette.elevatedSurface.ignoresSafeArea())
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.tr(store.language, zh: "取消", en: "Cancel")) { dismiss() }.disabled(busy)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if busy {
                        ProgressView()
                    } else {
                        Button(confirm, action: submit).disabled(!ready)
                    }
                }
            }
        }
        .tint(palette.accentStrong)
        .preferredColorScheme(store.colorScheme)
        .interactiveDismissDisabled(busy)
        .presentationDetents([.medium, .large])
        .presentationBackground(palette.elevatedSurface)
    }

    private func submit() {
        busy = true
        error = ""
        Task {
            do {
                try await save()
                dismiss()
            } catch let failure {
                error = failure.localizedDescription
            }
            busy = false
        }
    }
}

struct QrCodeImage: View {
    let text: String

    @Environment(\.displayScale) private var displayScale

    var body: some View {
        if let matrix = QrCode.shared.encodeOrNull(text: text) {
            Canvas { context, size in
                // Four light modules around the code, as scanners expect; whole pixels keep the edges sharp.
                let count = Int(matrix.size)
                let unit = (min(size.width, size.height) * displayScale / CGFloat(count + 8)).rounded(.down) / displayScale
                let origin = CGPoint(x: (size.width - unit * CGFloat(count)) / 2, y: (size.height - unit * CGFloat(count)) / 2)
                context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(.white))
                var dark = Path()
                for y in 0..<count {
                    for x in 0..<count where matrix.isDark(x: Int32(x), y: Int32(y)) {
                        dark.addRect(CGRect(x: origin.x + unit * CGFloat(x), y: origin.y + unit * CGFloat(y), width: unit, height: unit))
                    }
                }
                context.fill(dark, with: .color(.black))
            }
            .clipShape(RoundedRectangle(cornerRadius: 12))
        }
    }
}

enum SettingsClipboard {
    /// Stays on this phone and disappears after a minute.
    static func copySensitive(_ text: String) {
        UIPasteboard.general.setItems(
            [[UTType.utf8PlainText.identifier: text]],
            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(60)]
        )
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }
}

enum SettingsTime {
    private static let short: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateFormat = "MM-dd HH:mm"
        return formatter
    }()

    static func text(_ milliseconds: Int64?) -> String {
        guard let milliseconds, milliseconds > 0 else { return "" }
        return short.string(from: Date(timeIntervalSince1970: TimeInterval(milliseconds) / 1000))
    }

    static func text(iso: String) -> String {
        text(QuotaTrend.shared.parseIsoMillis(raw: iso)?.int64Value)
    }
}
