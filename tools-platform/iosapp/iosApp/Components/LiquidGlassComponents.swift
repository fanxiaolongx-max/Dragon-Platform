import AVFoundation
import AVKit
import CryptoKit
import SwiftUI
import UIKit
import shared

/// Ambient soft backdrop matching Dragon Claw Homepage v2 while letting iOS 26 Liquid Glass refract real color.
struct DragonClawBackdrop: View {
    let palette: DragonClawPalette

    var body: some View {
        // The circles are wider than most phones. As overlays they stay out of the layout;
        // side by side with the content they stretched every page past the screen edges.
        palette.background
            .overlay { glow(palette.ambientGlowPrimary, size: 440, radius: 260).offset(x: 130, y: -220) }
            .overlay { glow(palette.ambientGlowSecondary, size: 380, radius: 240).offset(x: -140, y: 260) }
            .ignoresSafeArea()
    }

    private func glow(_ color: Color, size: CGFloat, radius: CGFloat) -> some View {
        Circle()
            .fill(RadialGradient(colors: [color, .clear], center: .center, startRadius: 10, endRadius: radius))
            .frame(width: size, height: size)
            .allowsHitTesting(false)
    }
}

/// Top or floating circular Liquid Glass icon button with Apple HIG 44pt touch-target compliance.
struct GlassCircleIconButton: View {
    let systemImage: String
    var tint: Color? = nil
    var palette: DragonClawPalette? = nil
    var accessibilityLabel: String = ""
    let action: () -> Void

    var body: some View {
        Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            action()
        } label: {
            Image(systemName: systemImage)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(tint ?? (palette?.inkPrimary ?? .primary))
                .frame(width: 34, height: 34)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: .circle)
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityLabel(accessibilityLabel)
    }
}

/// Native iOS 26 Liquid Glass segmented switcher with synchronized morphing pill indicator (`Chat` / `Tools`).
struct GlassModeSegmentedPill<Option: Hashable>: View {
    let options: [(Option, String, String)]
    @Binding var selection: Option
    let palette: DragonClawPalette
    @Namespace private var glassNamespace

    var body: some View {
        GlassEffectContainer(spacing: 6) {
            HStack(spacing: 4) {
                ForEach(options, id: \.0) { option, title, icon in
                    let isSelected = selection == option
                    Button {
                        withAnimation(.snappy(duration: 0.28, extraBounce: 0.08)) {
                            selection = option
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: icon)
                                .font(.system(size: 11.5, weight: .semibold))
                            Text(title)
                                .font(.system(size: 12, weight: .semibold))
                        }
                        .foregroundStyle(isSelected ? palette.accentStrong : palette.inkSecondary)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6.5)
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .background {
                        if isSelected {
                            Capsule()
                                .fill(palette.accent.opacity(palette.isDark ? 0.22 : 0.14))
                                .glassEffectID("modeSelection", in: glassNamespace)
                        }
                    }
                }
            }
            .padding(4)
            .glassEffect(.regular.interactive(), in: .capsule)
        }
    }
}

/// Structured block + inline Markdown renderer powered by shared `MarkdownParser`.
struct MarkdownMessageView: View {
    let text: String
    let palette: DragonClawPalette
    var token: String = ""
    var baseUrl: String = ""
    var onTapImage: ((String, String) -> Void)? = nil

    private var blocks: [MdBlock] {
        MarkdownParser.shared.parse(raw: text)
    }

    /// Consecutive text blocks share one view, so a long-press selection can be dragged across paragraphs and lists.
    private enum Segment {
        case text([MdBlock])
        case run(MarkdownRenderRun)
    }

    private func segments(of blocks: [MdBlock]) -> [Segment] {
        var result: [Segment] = []
        var pending: [MdBlock] = []
        for run in DragonClawHelpers.shared.buildMarkdownRenderRuns(blocks: blocks) {
            if let block = run.block, isFlowingText(block) {
                pending.append(block)
                continue
            }
            if !pending.isEmpty {
                result.append(.text(pending))
                pending = []
            }
            result.append(.run(run))
        }
        if !pending.isEmpty { result.append(.text(pending)) }
        return result
    }

    private func isFlowingText(_ block: MdBlock) -> Bool {
        switch block.kind {
        case .heading, .paragraph, .bulletItem, .orderedItem: return true
        default: return false
        }
    }

    var body: some View {
        let blocks = self.blocks
        VStack(alignment: .leading, spacing: 9) {
            if blocks.isEmpty && !text.isEmpty {
                SelectableTextView(text, size: 14.5, color: palette.inkPrimary, lineSpacing: 4.5)
            } else {
                ForEach(Array(segments(of: blocks).enumerated()), id: \.offset) { index, segment in
                    switch segment {
                    case .text(let textBlocks):
                        SelectableTextView(attributedText: flowingText(textBlocks), isMarkdown: true)
                            .padding(.top, index > 0 && textBlocks.first?.kind == .heading ? 6 : 0)
                    case .run(let run):
                        runView(run)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .environment(\.openURL, OpenURLAction { url in
            let urlStr = url.absoluteString
            if DragonClawHelpers.shared.isPlatformAgentFileUrl(rawUrlOrPath: urlStr, baseUrl: baseUrl) {
                Task { @MainActor in
                    await PlatformAssetDownloader.shared.downloadAndPresentShareSheet(
                        urlString: urlStr,
                        token: token,
                        baseUrl: baseUrl
                    )
                }
                return .handled
            }
            return .systemAction
        })
    }

    @ViewBuilder
    private func runView(_ run: MarkdownRenderRun) -> some View {
        if run.imageGroup.count >= 2 {
            let deckItems: [LightboxImageItem] = run.imageGroup.compactMap { imgBlock in
                let resolved = DragonClawHelpers.shared.resolveImageSourceUrl(baseUrl: baseUrl, rawSrc: imgBlock.imageUrl)
                let finalUrl = resolved.isEmpty ? imgBlock.imageUrl : resolved
                guard !finalUrl.isEmpty else { return nil }
                let title = imgBlock.imageAlt.isEmpty
                    ? DragonClawHelpers.shared.basename(pathOrUrl: imgBlock.imageUrl)
                    : imgBlock.imageAlt
                return LightboxImageItem(urlString: finalUrl, title: title)
            }
            if !deckItems.isEmpty {
                ChatStackedImageDeckView(
                    items: deckItems,
                    token: token,
                    palette: palette,
                    onOpenLightbox: { items, tappedIdx in
                        guard items.indices.contains(tappedIdx) else { return }
                        let chosen = items[tappedIdx]
                        onTapImage?(chosen.urlString, chosen.title)
                    }
                )
                .padding(.vertical, 2)
            }
        } else if let block = run.block {
            blockView(block)
        }
    }

    @ViewBuilder
    private func blockView(_ block: MdBlock) -> some View {
        switch block.kind {
        case .blockquote:
            HStack(alignment: .top, spacing: 10) {
                RoundedRectangle(cornerRadius: 2, style: .continuous)
                    .fill(palette.accentStrong.opacity(0.8))
                    .frame(width: 3)

                SelectableTextView(
                    attributedText: styledText(block.spans, baseSize: 14, paragraph: paragraphStyle(lineSpacing: 4)),
                    isMarkdown: true
                )
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(palette.elevatedSurface.opacity(0.65), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

        case .divider:
            Rectangle()
                .fill(palette.hairLine)
                .frame(height: 1)
                .padding(.vertical, 4)

        case .codeBlock:
            codeBlockView(language: block.codeLanguage, code: block.codeText)

        case .table:
            tableBlockView(rows: block.tableRows)

        case .image:
            let resolved = DragonClawHelpers.shared.resolveImageSourceUrl(baseUrl: baseUrl, rawSrc: block.imageUrl)
            let finalUrl = resolved.isEmpty ? block.imageUrl : resolved
            if !finalUrl.isEmpty {
                AuthenticatedRemoteImageView(
                    urlString: finalUrl,
                    token: token,
                    alt: block.imageAlt,
                    adaptiveMaxWidth: 232,
                    cornerRadius: 14,
                    palette: palette
                ) { _ in
                    onTapImage?(finalUrl, block.imageAlt)
                }
                .padding(.vertical, 2)
            }

        case .audio:
            let resolved = DragonClawHelpers.shared.resolveImageSourceUrl(baseUrl: baseUrl, rawSrc: block.audioUrl)
            let finalUrl = resolved.isEmpty ? block.audioUrl : resolved
            if !finalUrl.isEmpty {
                AuthenticatedAudioPlayerCard(
                    urlString: finalUrl,
                    title: block.audioTitle,
                    token: token,
                    baseUrl: baseUrl,
                    palette: palette
                )
                .padding(.vertical, 2)
            }

        default:
            SelectableTextView(attributedText: flowingText([block]), isMarkdown: true)
        }
    }

    @ViewBuilder
    private func codeBlockView(language: String, code: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.isEmpty ? "CODE" : language.uppercased())
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(palette.inkMuted)
                Spacer()
                Button {
                    UIPasteboard.general.string = code
                } label: {
                    Image(systemName: "doc.on.doc")
                        .font(.caption2)
                        .foregroundStyle(palette.inkSecondary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(palette.hairLine)

            ScrollView(.horizontal, showsIndicators: false) {
                SelectableTextView(
                    code,
                    size: 12.5,
                    color: palette.inkPrimary,
                    lineSpacing: 2.5,
                    monospaced: true,
                    fillsWidth: false
                )
                .padding(11)
            }
        }
        .background(palette.elevatedSurface)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(palette.hairLine, lineWidth: 0.75)
        )
    }

    @ViewBuilder
    private func tableBlockView(rows: [[[MdSpan]]]) -> some View {
        let columnCount = rows.map { $0.count }.max() ?? 0
        let columnWidths: [CGFloat] = (0..<columnCount).map { column in
            let longest = rows.map { row in
                row.indices.contains(column) ? row[column].map { $0.text.count }.reduce(0, +) : 0
            }.max() ?? 0
            return min(220, max(100, CGFloat(longest) * 10 + 20))
        }
        ScrollView(.horizontal, showsIndicators: true) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.offset) { rowIdx, row in
                    HStack(alignment: .top, spacing: 0) {
                        ForEach(Array(row.enumerated()), id: \.offset) { colIdx, cell in
                            Text(attributedSpans(cell, baseSize: 13, forceBold: rowIdx == 0))
                                .foregroundStyle(palette.inkPrimary)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .frame(width: columnWidths[colIdx], alignment: .leading)
                                .fixedSize(horizontal: false, vertical: true)
                                .textSelection(.enabled)
                        }
                    }
                    .background(rowIdx == 0 ? palette.hairLine.opacity(0.65)
                                : (rowIdx.isMultiple(of: 2) ? palette.hairLine.opacity(0.2) : .clear))
                    if rowIdx < rows.count - 1 {
                        Rectangle()
                            .fill(palette.hairLine)
                            .frame(height: 0.75)
                    }
                }
            }
            .background(palette.elevatedSurface.opacity(0.6))
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .stroke(palette.hairLine, lineWidth: 0.75)
            )
        }
    }

    private func paragraphStyle(lineSpacing: CGFloat) -> NSMutableParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.lineSpacing = lineSpacing
        return style
    }

    /// Headings, paragraphs and list items as one attributed string; indents and gaps are paragraph styles.
    private func flowingText(_ blocks: [MdBlock]) -> NSAttributedString {
        let result = NSMutableAttributedString()
        for (index, block) in blocks.enumerated() {
            let isLast = index == blocks.count - 1
            let isHeading = block.kind == .heading
            let style = paragraphStyle(lineSpacing: isHeading ? 3.5 : 4.5)
            style.paragraphSpacing = isLast ? 0 : 9
            if isHeading && index > 0 { style.paragraphSpacingBefore = 6 }

            var baseSize: CGFloat = 14.5
            if isHeading {
                switch block.level {
                case 1: baseSize = 18
                case 2: baseSize = 16.5
                case 3: baseSize = 15.5
                default: break
                }
            } else if block.kind == .bulletItem || block.kind == .orderedItem {
                result.append(listMarker(block, style: style))
            }
            result.append(styledText(block.spans, baseSize: baseSize, forceBold: isHeading, paragraph: style))
            if !isLast {
                result.append(NSAttributedString(string: "\n", attributes: [
                    .font: UIFont.systemFont(ofSize: baseSize),
                    .paragraphStyle: style
                ]))
            }
        }
        return result
    }

    /// Marker plus a tab to the text column. Sets the hanging indent of the list item on `style`.
    private func listMarker(_ block: MdBlock, style: NSMutableParagraphStyle) -> NSAttributedString {
        let level = Int(block.level)
        let indent = CGFloat(level * 15)
        let isBullet = block.kind == .bulletItem
        let marker = isBullet ? (level == 0 ? "•" : (level == 1 ? "◦" : "▪")) : block.marker
        let font = isBullet
            ? UIFont.systemFont(ofSize: 14.5, weight: .bold)
            : UIFont.monospacedDigitSystemFont(ofSize: 14.5, weight: .semibold)
        let markerWidth = ceil((marker as NSString).size(withAttributes: [.font: font]).width)

        // Bullets are centered in a 12 pt column, numbers are right-aligned in a column of at least 20 pt.
        let column = max(isBullet ? 12 : 20, markerWidth)
        let textStart = indent + column + (isBullet ? 8 : 7)
        style.firstLineHeadIndent = indent + (isBullet ? (column - markerWidth) / 2 : column - markerWidth)
        style.headIndent = textStart
        style.tabStops = [NSTextTab(textAlignment: .left, location: textStart)]

        return NSAttributedString(string: marker + "\t", attributes: [
            .font: font,
            .foregroundColor: UIColor(isBullet && level > 0 ? palette.inkSecondary : palette.inkPrimary),
            .paragraphStyle: style
        ])
    }

    /// UIKit counterpart of `attributedSpans`, which only tables still use.
    private func styledText(
        _ spans: [MdSpan],
        baseSize: CGFloat,
        forceBold: Bool = false,
        paragraph: NSParagraphStyle
    ) -> NSAttributedString {
        let result = NSMutableAttributedString()
        func append(_ text: String, font: UIFont, color: Color, background: Color? = nil, link: URL? = nil, underlined: Bool = false) {
            var attributes: [NSAttributedString.Key: Any] = [
                .font: font,
                .foregroundColor: UIColor(color),
                .paragraphStyle: paragraph
            ]
            if let background { attributes[.backgroundColor] = UIColor(background) }
            if let link { attributes[.link] = link }
            if underlined { attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue }
            // A line break inside a block must not start a new paragraph with its own spacing.
            let singleParagraph = text.replacingOccurrences(of: "\n", with: "\u{2028}")
            result.append(NSAttributedString(string: singleParagraph, attributes: attributes))
        }
        let codeFont = { (weight: UIFont.Weight) in
            UIFont.monospacedSystemFont(ofSize: max(12, baseSize - 1.2), weight: weight)
        }

        for span in spans {
            let bold = forceBold || span.isBold || span.kind == .bold
            switch span.kind {
            case .code:
                append("\u{202F}\(span.text)\u{202F}", font: codeFont(.medium), color: codeForeground, background: codeBackground)

            case .symbolChip:
                if let badge = span.badge, !badge.isEmpty {
                    append(
                        "\u{202F}\(badge) ",
                        font: UIFont.monospacedSystemFont(ofSize: max(10, baseSize - 3.5), weight: .bold),
                        color: badgeColor(badge),
                        background: chipBackground
                    )
                } else {
                    append("\u{202F}", font: codeFont(.semibold), color: chipForeground, background: chipBackground)
                }
                append("\(span.text)\u{202F}", font: codeFont(.semibold), color: chipForeground, background: chipBackground)

            case .webLink:
                var link: URL?
                if let urlStr = span.url {
                    let resolved = DragonClawHelpers.shared.resolveImageSourceUrl(baseUrl: baseUrl, rawSrc: urlStr)
                    link = URL(string: resolved.isEmpty ? urlStr : resolved)
                }
                append(
                    span.text,
                    font: UIFont.systemFont(ofSize: baseSize, weight: bold ? .semibold : .medium),
                    color: palette.accentStrong,
                    link: link,
                    underlined: true
                )

            default:
                var font = UIFont.systemFont(ofSize: baseSize, weight: bold ? .semibold : .regular)
                if span.isItalic || span.kind == .italic,
                   let italic = font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(.traitItalic)) {
                    font = UIFont(descriptor: italic, size: baseSize)
                }
                append(span.text, font: font, color: palette.inkPrimary)
            }
        }
        return result
    }

    private var codeBackground: Color {
        palette.isDark ? Color(white: 0.22) : Color(red: 0.91, green: 0.94, blue: 0.97)
    }

    private var codeForeground: Color {
        palette.isDark ? Color(red: 0.90, green: 0.93, blue: 0.98) : Color(red: 0.14, green: 0.20, blue: 0.28)
    }

    private var chipBackground: Color {
        palette.isDark ? Color(red: 0.14, green: 0.20, blue: 0.30) : Color(red: 0.90, green: 0.94, blue: 0.99)
    }

    private var chipForeground: Color {
        palette.isDark ? Color(red: 0.62, green: 0.80, blue: 1.0) : Color(red: 0.10, green: 0.36, blue: 0.70)
    }

    private func attributedSpans(
        _ spans: [MdSpan],
        baseSize: CGFloat,
        forceBold: Bool = false
    ) -> AttributedString {
        var result = AttributedString()
        for span in spans {
            let bold = forceBold || span.isBold || span.kind == .bold
            switch span.kind {
            case .code:
                var piece = AttributedString("\u{202F}\(span.text)\u{202F}")
                piece.font = .system(size: max(12, baseSize - 1.2), weight: .medium, design: .monospaced)
                piece.foregroundColor = codeForeground
                piece.backgroundColor = codeBackground
                result += piece

            case .symbolChip:
                if let badge = span.badge, !badge.isEmpty {
                    var tag = AttributedString("\u{202F}\(badge) ")
                    tag.font = .system(size: max(10, baseSize - 3.5), weight: .bold, design: .monospaced)
                    tag.foregroundColor = badgeColor(badge)
                    tag.backgroundColor = chipBackground
                    result += tag
                } else {
                    var pad = AttributedString("\u{202F}")
                    pad.backgroundColor = chipBackground
                    result += pad
                }
                var label = AttributedString("\(span.text)\u{202F}")
                label.font = .system(size: max(12, baseSize - 1.2), weight: .semibold, design: .monospaced)
                label.foregroundColor = chipForeground
                label.backgroundColor = chipBackground
                result += label

            case .webLink:
                var piece = AttributedString(span.text)
                piece.font = .system(size: baseSize, weight: bold ? .semibold : .medium)
                piece.foregroundColor = palette.accentStrong
                piece.underlineStyle = .single
                if let urlStr = span.url {
                    let resolved = DragonClawHelpers.shared.resolveImageSourceUrl(baseUrl: baseUrl, rawSrc: urlStr)
                    if let url = URL(string: resolved.isEmpty ? urlStr : resolved) {
                        piece.link = url
                    }
                }
                result += piece

            case .plain, .bold, .italic:
                var piece = AttributedString(span.text)
                var font = Font.system(size: baseSize, weight: bold ? .semibold : .regular)
                if span.isItalic || span.kind == .italic {
                    font = font.italic()
                }
                piece.font = font
                piece.foregroundColor = palette.inkPrimary
                result += piece

            default:
                var piece = AttributedString(span.text)
                piece.font = .system(size: baseSize, weight: bold ? .semibold : .regular)
                piece.foregroundColor = palette.inkPrimary
                result += piece
            }
        }
        return result
    }

    private func badgeColor(_ badge: String) -> Color {
        switch badge {
        case "PY": return Color(red: 0.22, green: 0.72, blue: 0.45)
        case "JS", "TS": return Color(red: 0.85, green: 0.62, blue: 0.14)
        case "KT", "SW": return Color(red: 0.90, green: 0.42, blue: 0.24)
        default: return palette.accentStrong
        }
    }
}

struct LightboxImageItem: Identifiable, Hashable {
    let id = UUID()
    let urlString: String
    let title: String
}

struct LightboxPayload: Identifiable {
    let id = UUID()
    let items: [LightboxImageItem]
    let initialIndex: Int
    let token: String
}

final class AuthenticatedImageCache: @unchecked Sendable {
    static let shared = AuthenticatedImageCache()
    private let cache = NSCache<NSString, UIImage>()

    private init() {
        cache.countLimit = 120
        cache.totalCostLimit = 80 * 1024 * 1024
    }

    func cached(for key: String) -> UIImage? {
        cache.object(forKey: key as NSString)
    }

    func cachedImage(urlString: String, token: String) -> UIImage? {
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        return cached(for: "\(trimmed)#\(token.prefix(12))")
    }

    func store(_ image: UIImage, for key: String) {
        let bytes = Int(image.size.width * image.size.height * image.scale * image.scale * 4)
        cache.setObject(image, forKey: key as NSString, cost: max(1, bytes))
    }

    func load(urlString: String, token: String) async -> UIImage? {
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let cacheKey = "\(trimmed)#\(token.prefix(12))"
        if let hit = cached(for: cacheKey) {
            return hit
        }

        if trimmed.lowercased().hasPrefix("data:image/"),
           let commaIdx = trimmed.firstIndex(of: ",") {
            let b64 = String(trimmed[trimmed.index(after: commaIdx)...])
            if let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters),
               let img = UIImage(data: data) {
                store(img, for: cacheKey)
                return img
            }
            return nil
        }

        guard let url = URL(string: trimmed) else { return nil }
        var req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 25)
        if !token.isEmpty {
            req.setValue(DragonClawHelpers.shared.normalizeBearerHeader(rawToken: token), forHTTPHeaderField: "Authorization")
        }
        do {
            let (data, response) = try await URLSession.shared.data(for: req)
            if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                return nil
            }
            if let img = UIImage(data: data) {
                store(img, for: cacheKey)
                return img
            }
        } catch {
            return nil
        }
        return nil
    }
}

struct AuthenticatedRemoteImageView: View {
    let urlString: String
    let token: String
    var alt: String = ""
    var fixedSize: CGSize? = nil
    var adaptiveMaxWidth: CGFloat? = 246
    var cornerRadius: CGFloat = 16
    var innerPadding: CGFloat = 0
    let palette: DragonClawPalette
    var onTap: ((UIImage?) -> Void)? = nil

    @State private var loadedImage: UIImage?
    @State private var failed = false

    private var activeImage: UIImage? {
        loadedImage ?? AuthenticatedImageCache.shared.cachedImage(urlString: urlString, token: token)
    }

    private var resolvedFrame: (size: CGSize, padding: CGFloat, needsBackdrop: Bool) {
        if let fixed = fixedSize {
            return (fixed, innerPadding, false)
        }
        let img = activeImage
        let pxW = Int32((img?.size.width ?? 0) * (img?.scale ?? 1))
        let pxH = Int32((img?.size.height ?? 0) * (img?.scale ?? 1))
        let maxW = Double(adaptiveMaxWidth ?? 246)
        let frame = DragonClawHelpers.shared.computeAestheticSingleImageFrame(
            pixelWidth: pxW,
            pixelHeight: pxH,
            maxContainerWidth: maxW
        )
        return (
            CGSize(width: CGFloat(frame.width), height: CGFloat(frame.height)),
            max(innerPadding, CGFloat(frame.innerPadding)),
            frame.needsBackdropFrame
        )
    }

    @ViewBuilder
    private var cardSurface: some View {
        let layout = resolvedFrame
        let backdropFill = layout.needsBackdrop
            ? palette.cardSurface.opacity(palette.isDark ? 0.90 : 0.96)
            : palette.elevatedSurface.opacity(0.68)

        ZStack {
            if let uiImage = activeImage {
                Image(uiImage: uiImage)
                    .resizable()
                    .scaledToFit()
                    .padding(layout.padding)
                    .frame(width: layout.size.width, height: layout.size.height)
            } else if failed {
                VStack(spacing: 6) {
                    Image(systemName: "photo.badge.exclamationmark")
                        .font(.subheadline)
                        .foregroundStyle(palette.inkMuted)
                    if !alt.isEmpty {
                        Text(alt)
                            .font(.caption2)
                            .foregroundStyle(palette.inkSecondary)
                            .lineLimit(1)
                    }
                }
                .padding(10)
                .frame(width: layout.size.width, height: layout.size.height)
            } else {
                ProgressView()
                    .controlSize(.small)
                    .frame(width: layout.size.width, height: layout.size.height)
            }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .background(backdropFill)
        .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .stroke(palette.hairLine, lineWidth: 0.75)
        )
        .contentShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }

    var body: some View {
        Group {
            if let onTap {
                Button {
                    onTap(activeImage)
                } label: {
                    cardSurface
                }
                .buttonStyle(.plain)
            } else {
                cardSurface
            }
        }
        .task(id: "\(urlString)_\(token.prefix(12))") {
            failed = false
            if let hit = AuthenticatedImageCache.shared.cachedImage(urlString: urlString, token: token) {
                loadedImage = hit
                return
            }
            if let img = await AuthenticatedImageCache.shared.load(urlString: urlString, token: token) {
                loadedImage = img
            } else {
                failed = true
            }
        }
    }
}

enum ChatDeckGestureTags {
    static let horizontalDeckViewTag = 948271
    private static let excludedViews = NSHashTable<UIView>.weakObjects()

    @MainActor
    static func registerExcludedView(_ view: UIView) {
        if !excludedViews.contains(view) {
            excludedViews.add(view)
        }
    }

    @MainActor
    static func unregisterExcludedView(_ view: UIView) {
        excludedViews.remove(view)
    }

    @MainActor
    static func isPointInExcludedRegion(_ windowPoint: CGPoint, in window: UIWindow?) -> Bool {
        guard let window else { return false }
        for view in excludedViews.allObjects {
            guard view.window === window,
                  !view.isHidden,
                  view.alpha > 0.01,
                  view.bounds.width > 1,
                  view.bounds.height > 1 else {
                continue
            }
            var rectInWindow = view.convert(view.bounds, to: window)
            if rectInWindow.maxX <= 1 || rectInWindow.minX >= window.bounds.width - 1 {
                continue
            }
            var cursor = view.superview
            while let parent = cursor {
                if parent.clipsToBounds {
                    rectInWindow = rectInWindow.intersection(parent.convert(parent.bounds, to: window))
                    if rectInWindow.isNull || rectInWindow.isEmpty { break }
                }
                cursor = parent.superview
            }
            if !rectInWindow.isNull && !rectInWindow.isEmpty && rectInWindow.contains(windowPoint) {
                return true
            }
        }
        return false
    }
}

private struct HorizontalGestureExclusionBridge: UIViewRepresentable {
    func makeUIView(context: Context) -> ProbeView {
        let view = ProbeView()
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = false
        view.tag = ChatDeckGestureTags.horizontalDeckViewTag
        return view
    }

    func updateUIView(_ uiView: ProbeView, context: Context) {
        uiView.tag = ChatDeckGestureTags.horizontalDeckViewTag
        if uiView.window != nil {
            ChatDeckGestureTags.registerExcludedView(uiView)
        }
    }

    static func dismantleUIView(_ uiView: ProbeView, coordinator: ()) {
        ChatDeckGestureTags.unregisterExcludedView(uiView)
    }

    final class ProbeView: UIView {
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window != nil {
                ChatDeckGestureTags.registerExcludedView(self)
            } else {
                ChatDeckGestureTags.unregisterExcludedView(self)
            }
        }
    }
}

extension View {
    func dragonClawExcludeHorizontalSwipe() -> some View {
        background(HorizontalGestureExclusionBridge())
    }
}

private struct InteractiveDeckGestureOverlay: UIViewRepresentable {
    let onTap: () -> Void
    let onDragChanged: (CGFloat) -> Void
    let onDragEnded: (CGFloat, CGFloat) -> Void
    let onDragCancelled: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = true
        view.tag = ChatDeckGestureTags.horizontalDeckViewTag

        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleTap))
        tap.cancelsTouchesInView = false
        tap.delaysTouchesBegan = false
        tap.delegate = context.coordinator

        let pan = UIPanGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handlePan(_:)))
        pan.maximumNumberOfTouches = 1
        pan.delaysTouchesBegan = false
        pan.cancelsTouchesInView = true
        pan.delegate = context.coordinator

        view.addGestureRecognizer(tap)
        view.addGestureRecognizer(pan)
        context.coordinator.panRecognizer = pan
        return view
    }

    func updateUIView(_ uiView: UIView, context: Context) {
        context.coordinator.parent = self
        uiView.tag = ChatDeckGestureTags.horizontalDeckViewTag
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var parent: InteractiveDeckGestureOverlay
        weak var panRecognizer: UIPanGestureRecognizer?

        init(parent: InteractiveDeckGestureOverlay) {
            self.parent = parent
        }

        @objc func handleTap() {
            parent.onTap()
        }

        @objc func handlePan(_ pan: UIPanGestureRecognizer) {
            guard let view = pan.view else { return }
            let tx = pan.translation(in: view).x
            let vx = pan.velocity(in: view).x
            switch pan.state {
            case .began, .changed:
                parent.onDragChanged(tx)
            case .ended:
                parent.onDragEnded(tx, vx)
            case .cancelled, .failed:
                parent.onDragCancelled()
            default:
                break
            }
        }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            if gestureRecognizer === panRecognizer, let view = gestureRecognizer.view,
               let pan = gestureRecognizer as? UIPanGestureRecognizer {
                let t = pan.translation(in: view)
                let absTx = abs(t.x)
                let absTy = abs(t.y)
                // Only claim horizontal swipes; leave vertical drags cleanly to parent transcript ScrollView.
                return absTx >= 3 && absTx > absTy * 1.20
            }
            return true
        }

        func gestureRecognizer(
            _ gestureRecognizer: UIGestureRecognizer,
            shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
        ) -> Bool {
            false
        }
    }
}

struct ChatStackedImageDeckView: View {
    let items: [LightboxImageItem]
    let token: String
    let palette: DragonClawPalette
    let onOpenLightbox: ([LightboxImageItem], Int) -> Void

    @State private var activeIndex: Int = 0
    @State private var dragOffsetX: CGFloat = 0
    @State private var isCommitting: Bool = false

    private let cardWidth: CGFloat = 204
    private let cardHeight: CGFloat = 248

    private var safeActive: Int {
        guard !items.isEmpty else { return 0 }
        return ((activeIndex % items.count) + items.count) % items.count
    }

    var body: some View {
        if items.isEmpty {
            EmptyView()
        } else if items.count == 1, let single = items.first {
            AuthenticatedRemoteImageView(
                urlString: single.urlString,
                token: token,
                alt: single.title,
                adaptiveMaxWidth: 246,
                cornerRadius: 16,
                palette: palette
            ) { _ in
                onOpenLightbox(items, 0)
            }
        } else {
            let count = items.count
            let visibleDepths = min(3, count)
            let peekWidth: CGFloat = visibleDepths >= 3 ? 30 : 16
            let current = safeActive
            let prevIdx = (current - 1 + count) % count
            let draggingRight = dragOffsetX > 3
            let rightProgress = draggingRight ? min(1, max(0, dragOffsetX / (cardWidth * 0.62))) : 0
            let leftProgress = dragOffsetX < -3 ? min(1, max(0, -dragOffsetX / (cardWidth * 0.62))) : 0

            VStack(alignment: .center, spacing: 8) {
                ZStack(alignment: .leading) {
                    ForEach((0..<visibleDepths).reversed(), id: \.self) { depth in
                        let idx = (current + depth) % count
                        if !(draggingRight && depth > 0 && idx == prevIdx) {
                            let isFront = depth == 0
                            let metrics = layerMetrics(
                                depth: depth,
                                draggingRight: draggingRight,
                                leftProgress: leftProgress,
                                rightProgress: rightProgress
                            )
                            deckCard(
                                item: items[idx],
                                isFront: isFront && !draggingRight,
                                counterText: (isFront && !draggingRight) ? "\(idx + 1) / \(count)" : nil
                            )
                            .frame(width: cardWidth, height: cardHeight)
                            .scaleEffect(metrics.scale)
                            .rotationEffect(.degrees(metrics.rotation))
                            .offset(x: metrics.offsetX)
                            .opacity(metrics.opacity)
                            .zIndex(Double(visibleDepths - depth))
                        }
                    }

                    if draggingRight {
                        deckCard(
                            item: items[prevIdx],
                            isFront: true,
                            counterText: "\(prevIdx + 1) / \(count)"
                        )
                        .frame(width: cardWidth, height: cardHeight)
                        .scaleEffect(0.92 + 0.08 * rightProgress)
                        .rotationEffect(.degrees(3.2 * (1 - rightProgress)))
                        .offset(x: -cardWidth * 0.56 * (1 - rightProgress))
                        .opacity(min(1, max(0, 0.40 + 0.60 * rightProgress)))
                        .zIndex(10)
                    }
                }
                .frame(width: cardWidth + peekWidth, height: cardHeight, alignment: .leading)
                .overlay(
                    InteractiveDeckGestureOverlay(
                        onTap: {
                            guard !isCommitting else { return }
                            onOpenLightbox(items, safeActive)
                        },
                        onDragChanged: { tx in
                            guard !isCommitting else { return }
                            dragOffsetX = min(cardWidth * 0.95, max(-cardWidth * 0.95, tx))
                        },
                        onDragEnded: { tx, vx in
                            guard !isCommitting else { return }
                            let clamped = min(cardWidth * 0.95, max(-cardWidth * 0.95, tx))
                            let threshold = cardWidth * 0.22
                            if clamped < -threshold || vx < -340 {
                                isCommitting = true
                                let haptic = UIImpactFeedbackGenerator(style: .light)
                                haptic.prepare()
                                haptic.impactOccurred()
                                withAnimation(.easeOut(duration: 0.20)) {
                                    dragOffsetX = -cardWidth * 1.35
                                }
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.21) {
                                    var transaction = Transaction()
                                    transaction.disablesAnimations = true
                                    withTransaction(transaction) {
                                        activeIndex = (safeActive + 1) % count
                                        dragOffsetX = 0
                                        isCommitting = false
                                    }
                                }
                            } else if clamped > threshold || vx > 340 {
                                isCommitting = true
                                let haptic = UIImpactFeedbackGenerator(style: .light)
                                haptic.prepare()
                                haptic.impactOccurred()
                                withAnimation(.easeOut(duration: 0.20)) {
                                    dragOffsetX = cardWidth * 0.65
                                }
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.21) {
                                    var transaction = Transaction()
                                    transaction.disablesAnimations = true
                                    withTransaction(transaction) {
                                        activeIndex = (safeActive - 1 + count) % count
                                        dragOffsetX = 0
                                        isCommitting = false
                                    }
                                }
                            } else {
                                withAnimation(.spring(response: 0.28, dampingFraction: 0.82)) {
                                    dragOffsetX = 0
                                }
                            }
                        },
                        onDragCancelled: {
                            guard !isCommitting else { return }
                            withAnimation(.spring(response: 0.26, dampingFraction: 0.84)) {
                                dragOffsetX = 0
                            }
                        }
                    )
                )

                HStack(spacing: 5) {
                    let targetIdx = isCommitting
                        ? (dragOffsetX < 0 ? (current + 1) % count : (current - 1 + count) % count)
                        : current
                    ForEach(0..<min(count, 8), id: \.self) { dotIdx in
                        let active = dotIdx == targetIdx
                        Capsule()
                            .fill(active ? palette.accentStrong : palette.inkMuted.opacity(0.34))
                            .frame(width: active ? 14 : 5, height: 5)
                            .animation(.spring(response: 0.26, dampingFraction: 0.82), value: active)
                    }
                }
                .frame(width: cardWidth)
            }
            .onChange(of: items.map(\.urlString)) { _, _ in
                activeIndex = 0
                dragOffsetX = 0
                isCommitting = false
            }
        }
    }

    private func layerMetrics(
        depth: Int,
        draggingRight: Bool,
        leftProgress: CGFloat,
        rightProgress: CGFloat
    ) -> (offsetX: CGFloat, scale: CGFloat, rotation: Double, opacity: Double) {
        if draggingRight {
            let offsetX: CGFloat = switch depth {
            case 0: 15 * 0.65 * rightProgress
            case 1: 15 + 13 * rightProgress
            default: 28
            }
            let scale: CGFloat = switch depth {
            case 0: 1.0 - 0.05 * rightProgress
            case 1: 0.94 - 0.05 * rightProgress
            default: 0.88
            }
            let rotation: Double = depth == 0 ? Double(1.5 * rightProgress) : 1.4
            let opacity: Double = switch depth {
            case 0: Double(1.0 - 0.08 * rightProgress)
            case 1: 0.95
            default: 0.88
            }
            return (offsetX, scale, rotation, opacity)
        } else {
            let offsetX: CGFloat = switch depth {
            case 0: dragOffsetX
            case 1: 15 * (1 - leftProgress)
            default: 28 - 13 * leftProgress
            }
            let scale: CGFloat = switch depth {
            case 0: 1.0 - 0.04 * leftProgress
            case 1: 0.94 + 0.06 * leftProgress
            default: 0.88 + 0.06 * leftProgress
            }
            let rotation: Double = switch depth {
            case 0: Double(-5.8 * min(1.4, max(0, -dragOffsetX / (cardWidth * 0.62))))
            case 1: Double(1.4 * (1 - leftProgress))
            default: Double(2.4 - 1.0 * leftProgress)
            }
            let dismissRatio = max(0, -dragOffsetX / (cardWidth * 1.15))
            let opacity: Double = switch depth {
            case 0: Double(max(0, 1.0 - dismissRatio * 1.12))
            case 1: Double(min(1.0, 0.95 + 0.05 * leftProgress))
            default: Double(min(1.0, 0.88 + 0.07 * leftProgress))
            }
            return (offsetX, scale, rotation, opacity)
        }
    }

    private func deckCard(
        item: LightboxImageItem,
        isFront: Bool,
        counterText: String?
    ) -> some View {
        let shape = RoundedRectangle(cornerRadius: 20, style: .continuous)
        return ZStack(alignment: .bottomTrailing) {
            AuthenticatedRemoteImageView(
                urlString: item.urlString,
                token: token,
                alt: item.title,
                fixedSize: CGSize(width: cardWidth - 8, height: cardHeight - 8),
                adaptiveMaxWidth: nil,
                cornerRadius: 16,
                innerPadding: 6,
                palette: palette,
                onTap: nil
            )
            .padding(4)

            if let counterText {
                HStack(spacing: 4) {
                    Text(counterText)
                        .font(.system(size: 10.5, weight: .semibold).monospacedDigit())
                        .foregroundStyle(.white)
                    Image(systemName: "arrow.up.left.and.arrow.down.right")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.9))
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(Color.black.opacity(0.56), in: Capsule())
                .overlay(Capsule().stroke(Color.white.opacity(0.22), lineWidth: 0.6))
                .padding(10)
            }
        }
        .frame(width: cardWidth, height: cardHeight)
        .background(palette.cardSurface.opacity(palette.isDark ? 0.94 : 0.98), in: shape)
        .overlay(
            shape.stroke(
                isFront ? (palette.isDark ? Color.white.opacity(0.16) : Color.black.opacity(0.10)) : palette.hairLine,
                lineWidth: isFront ? 1.0 : 0.75
            )
        )
        .shadow(
            color: Color.black.opacity(palette.isDark ? (isFront ? 0.36 : 0.22) : (isFront ? 0.14 : 0.07)),
            radius: isFront ? 12 : 5,
            x: 0,
            y: isFront ? 5 : 2
        )
    }
}

struct ChatAttachmentGalleryView: View {
    let attachments: [ChatAttachment]
    let token: String
    let baseUrl: String
    let palette: DragonClawPalette
    let language: String
    let onOpenLightbox: ([LightboxImageItem], Int) -> Void

    private var imageAttachments: [ChatAttachment] {
        attachments.filter(\.isImage)
    }

    private var audioAttachments: [ChatAttachment] {
        attachments.filter { !$0.isImage && !$0.isVideo && $0.isAudio }
    }

    private var fileAttachments: [ChatAttachment] {
        attachments.filter { !$0.isImage && !$0.isVideo && !$0.isAudio }
    }

    private var lightboxItems: [LightboxImageItem] {
        imageAttachments.map { att in
            LightboxImageItem(
                urlString: DragonClawHelpers.shared.resolveAttachmentUrl(baseUrl: baseUrl, attachment: att),
                title: att.displayName
            )
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !imageAttachments.isEmpty {
                let items = lightboxItems
                if imageAttachments.count == 1, let single = imageAttachments.first {
                    let url = items.first?.urlString ?? ""
                    AuthenticatedRemoteImageView(
                        urlString: url,
                        token: token,
                        alt: single.displayName,
                        adaptiveMaxWidth: 246,
                        cornerRadius: 16,
                        palette: palette
                    ) { _ in
                        onOpenLightbox(items, 0)
                    }
                } else {
                    ChatStackedImageDeckView(
                        items: items,
                        token: token,
                        palette: palette,
                        onOpenLightbox: onOpenLightbox
                    )
                }
            }

            ForEach(Array(attachments.filter(\.isVideo).enumerated()), id: \.offset) { _, video in
                ChatVideoCard(attachment: video, token: token, baseUrl: baseUrl, palette: palette, language: language)
                    .id(DragonClawHelpers.shared.resolveAttachmentUrl(baseUrl: baseUrl, attachment: video))
            }

            ForEach(Array(audioAttachments.enumerated()), id: \.offset) { _, audio in
                let url = DragonClawHelpers.shared.resolveAttachmentUrl(baseUrl: baseUrl, attachment: audio)
                if !url.isEmpty {
                    AuthenticatedAudioPlayerCard(
                        urlString: url,
                        title: audio.displayName,
                        token: token,
                        baseUrl: baseUrl,
                        palette: palette
                    )
                    .id(url)
                }
            }

            if !fileAttachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(Array(fileAttachments.enumerated()), id: \.offset) { _, file in
                            HStack(spacing: 5) {
                                Image(systemName: "doc.text.fill")
                                    .font(.caption2)
                                    .foregroundStyle(palette.accentStrong)
                                Text(file.displayName)
                                    .font(.caption2.weight(.medium))
                                    .foregroundStyle(palette.inkPrimary)
                                    .lineLimit(1)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(palette.elevatedSurface.opacity(0.9), in: Capsule())
                            .overlay(Capsule().stroke(palette.hairLine, lineWidth: 0.75))
                        }
                    }
                }
                .dragonClawExcludeHorizontalSwipe()
            }
        }
    }
}

private struct ChatVideoCard: View {
    let attachment: ChatAttachment
    let token: String
    let baseUrl: String
    let palette: DragonClawPalette
    let language: String
    @State private var player: AVPlayer?
    @State private var shouldLoad = false
    @State private var failed = false

    var body: some View {
        let url = DragonClawHelpers.shared.resolveAttachmentUrl(baseUrl: baseUrl, attachment: attachment)
        VStack(alignment: .leading, spacing: 8) {
            if let player {
                VideoPlayer(player: player)
                    .aspectRatio(16.0 / 9.0, contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            } else {
                Button {
                    failed = false
                    shouldLoad = true
                } label: {
                    if shouldLoad {
                        ProgressView()
                    } else {
                        Label(
                            failed ? L10n.tr(language, zh: "重试加载视频", en: "Retry loading video") :
                                L10n.tr(language, zh: "播放视频", en: "Play video"),
                            systemImage: failed ? "arrow.clockwise" : "play.circle.fill"
                        )
                    }
                }
                .buttonStyle(.plain)
                .disabled(shouldLoad)
                .frame(maxWidth: .infinity, minHeight: 58)
            }
            HStack {
                Text(attachment.displayName).font(.caption).lineLimit(1).truncationMode(.middle)
                Spacer()
                Button {
                    Task {
                        await PlatformAssetDownloader.shared.downloadAndPresentShareSheet(urlString: url, token: token, baseUrl: baseUrl)
                    }
                } label: {
                    Image(systemName: "square.and.arrow.down")
                }
                .accessibilityLabel(L10n.tr(language, zh: "下载视频", en: "Download video"))
            }
            .foregroundStyle(palette.inkSecondary)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.elevatedSurface, in: RoundedRectangle(cornerRadius: 16))
        .task(id: shouldLoad) {
            guard shouldLoad else { return }
            do {
                let file = try await PlatformAssetDownloader.shared.fetchCachedFile(urlString: url, token: token, baseUrl: baseUrl)
                try Task.checkCancellation()
                let video = AVPlayer(url: file)
                player = video
                video.play()
            } catch {
                if !Task.isCancelled { failed = true }
            }
            if !Task.isCancelled { shouldLoad = false }
        }
        .onDisappear {
            player?.pause()
            shouldLoad = false
        }
    }
}

struct ImageLightboxOverlay: View {
    let payload: LightboxPayload
    @Environment(\.dismiss) private var dismiss

    @State private var currentIndex: Int
    @State private var loadedImages: [Int: UIImage] = [:]
    @State private var shareSheetImage: UIImage?
    @State private var dismissOffsetY: CGFloat = 0
    @State private var isDismissing = false

    init(payload: LightboxPayload) {
        self.payload = payload
        _currentIndex = State(initialValue: min(max(0, payload.initialIndex), max(0, payload.items.count - 1)))
    }

    private var currentTitle: String {
        guard payload.items.indices.contains(currentIndex) else { return "" }
        return payload.items[currentIndex].title
    }

    private var dismissProgress: CGFloat {
        min(1, max(0, dismissOffsetY / 320))
    }

    private var backdropOpacity: Double {
        isDismissing ? 0 : Double(max(0.08, 1.0 - dismissProgress * 0.9))
    }

    private var chromeOpacity: Double {
        isDismissing ? 0 : Double(max(0, 1.0 - min(1, dismissOffsetY / 110)))
    }

    private var dragScale: CGFloat {
        max(0.84, 1.0 - dismissProgress * 0.16)
    }

    var body: some View {
        ZStack {
            Color.black
                .opacity(backdropOpacity)
                .ignoresSafeArea()

            TabView(selection: $currentIndex) {
                ForEach(Array(payload.items.enumerated()), id: \.offset) { idx, item in
                    ZoomableLightboxPage(
                        item: item,
                        token: payload.token,
                        isActivePage: idx == currentIndex,
                        onLoaded: { img in loadedImages[idx] = img },
                        onSwipeDismissChanged: { dy in
                            dismissOffsetY = max(0, dy)
                        },
                        onSwipeDismissEnded: { dy, velocityY in
                            if dy > 110 || velocityY > 650 {
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                withAnimation(.easeOut(duration: 0.18)) {
                                    isDismissing = true
                                    dismissOffsetY = max(dy + 240, 420)
                                }
                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.16) {
                                    dismiss()
                                }
                            } else {
                                withAnimation(.spring(response: 0.28, dampingFraction: 0.86)) {
                                    dismissOffsetY = 0
                                }
                            }
                        }
                    )
                    .tag(idx)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: payload.items.count > 1 ? .automatic : .never))
            .scaleEffect(dragScale)
            .offset(y: dismissOffsetY)
            .opacity(isDismissing ? 0 : 1)

            VStack {
                HStack(spacing: 12) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 40, height: 40)
                            .background(.ultraThinMaterial, in: Circle())
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)

                    VStack(alignment: .leading, spacing: 2) {
                        if !currentTitle.isEmpty {
                            Text(currentTitle)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.white)
                                .lineLimit(1)
                        }
                        if payload.items.count > 1 {
                            Text("\(currentIndex + 1) / \(payload.items.count)")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.white.opacity(0.72))
                        }
                    }

                    Spacer()

                    if let activeImage = loadedImages[currentIndex] {
                        Button {
                            shareSheetImage = activeImage
                        } label: {
                            Image(systemName: "square.and.arrow.up")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(.white)
                                .frame(width: 40, height: 40)
                                .background(.ultraThinMaterial, in: Circle())
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .opacity(chromeOpacity)

                Spacer()
            }
        }
        .sheet(
            isPresented: Binding(
                get: { shareSheetImage != nil },
                set: { if !$0 { shareSheetImage = nil } }
            )
        ) {
            if let img = shareSheetImage {
                ActivityShareController(activityItems: [img])
            }
        }
    }
}

private struct ZoomableLightboxPage: View {
    let item: LightboxImageItem
    let token: String
    let isActivePage: Bool
    let onLoaded: (UIImage) -> Void
    let onSwipeDismissChanged: (CGFloat) -> Void
    let onSwipeDismissEnded: (CGFloat, CGFloat) -> Void

    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        ZStack {
            if let img = image {
                NativeZoomableImageView(
                    image: img,
                    isActivePage: isActivePage,
                    onSwipeDismissChanged: onSwipeDismissChanged,
                    onSwipeDismissEnded: onSwipeDismissEnded
                )
                .ignoresSafeArea()
            } else {
                Group {
                    if failed {
                        VStack(spacing: 10) {
                            Image(systemName: "photo.badge.exclamationmark")
                                .font(.largeTitle)
                                .foregroundStyle(.white.opacity(0.65))
                            Text(item.title.isEmpty ? "无法加载图片" : item.title)
                                .font(.caption)
                                .foregroundStyle(.white.opacity(0.75))
                        }
                    } else {
                        ProgressView()
                            .tint(.white)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 12)
                        .onChanged { value in
                            if value.translation.height > 0 && abs(value.translation.height) > abs(value.translation.width) {
                                onSwipeDismissChanged(value.translation.height)
                            }
                        }
                        .onEnded { value in
                            let vy = value.predictedEndTranslation.height - value.translation.height
                            onSwipeDismissEnded(max(0, value.translation.height), max(0, vy * 3.0))
                        }
                )
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task(id: item.urlString) {
            failed = false
            if let loaded = await AuthenticatedImageCache.shared.load(urlString: item.urlString, token: token) {
                image = loaded
                onLoaded(loaded)
            } else {
                failed = true
            }
        }
    }
}

/// Native UIKit UIScrollView zoom/pan container: runs pinch, focal double-tap, inertia pan, and bounce
/// purely in CoreAnimation at 120Hz without per-frame SwiftUI view invalidations, plus clean swipe-down-to-dismiss.
private final class ZoomableImageScrollView: UIScrollView {
    let imageView = UIImageView()
    private var lastBoundsSize: CGSize = .zero

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        minimumZoomScale = 1.0
        maximumZoomScale = 4.5
        bouncesZoom = true
        alwaysBounceVertical = false
        alwaysBounceHorizontal = false
        showsHorizontalScrollIndicator = false
        showsVerticalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        decelerationRate = .fast

        imageView.contentMode = .scaleAspectFit
        imageView.isUserInteractionEnabled = true
        addSubview(imageView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setImage(_ image: UIImage) {
        if imageView.image === image { return }
        imageView.image = image
        setZoomScale(1.0, animated: false)
        lastBoundsSize = .zero
        layoutImageToFit()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size.width > 0, bounds.size.height > 0 else { return }
        if bounds.size != lastBoundsSize {
            lastBoundsSize = bounds.size
            if zoomScale <= 1.01 {
                layoutImageToFit()
            } else {
                centerImageView()
            }
        }
    }

    func layoutImageToFit() {
        guard let img = imageView.image, bounds.width > 0, bounds.height > 0 else { return }
        let imgSize = img.size
        guard imgSize.width > 0, imgSize.height > 0 else { return }
        let widthRatio = bounds.width / imgSize.width
        let heightRatio = bounds.height / imgSize.height
        let fitScale = min(widthRatio, heightRatio)
        let fittedSize = CGSize(width: imgSize.width * fitScale, height: imgSize.height * fitScale)
        imageView.frame = CGRect(origin: .zero, size: fittedSize)
        contentSize = fittedSize
        centerImageView()
    }

    func centerImageView() {
        let offsetX = max((bounds.width - contentSize.width) * 0.5, 0)
        let offsetY = max((bounds.height - contentSize.height) * 0.5, 0)
        imageView.center = CGPoint(
            x: contentSize.width * 0.5 + offsetX,
            y: contentSize.height * 0.5 + offsetY
        )
    }
}

private struct NativeZoomableImageView: UIViewRepresentable {
    let image: UIImage
    let isActivePage: Bool
    let onSwipeDismissChanged: (CGFloat) -> Void
    let onSwipeDismissEnded: (CGFloat, CGFloat) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> ZoomableImageScrollView {
        let scrollView = ZoomableImageScrollView()
        scrollView.delegate = context.coordinator
        scrollView.setImage(image)

        let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleDoubleTap(_:)))
        doubleTap.numberOfTapsRequired = 2
        scrollView.addGestureRecognizer(doubleTap)

        let dismissPan = UIPanGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleDismissPan(_:)))
        dismissPan.delegate = context.coordinator
        dismissPan.maximumNumberOfTouches = 1
        scrollView.addGestureRecognizer(dismissPan)
        context.coordinator.scrollView = scrollView
        context.coordinator.dismissPan = dismissPan
        return scrollView
    }

    func updateUIView(_ scrollView: ZoomableImageScrollView, context: Context) {
        context.coordinator.parent = self
        scrollView.setImage(image)
        if !isActivePage && scrollView.zoomScale > 1.01 {
            scrollView.setZoomScale(1.0, animated: false)
            scrollView.layoutImageToFit()
        }
    }

    final class Coordinator: NSObject, UIScrollViewDelegate, UIGestureRecognizerDelegate {
        var parent: NativeZoomableImageView
        weak var scrollView: ZoomableImageScrollView?
        weak var dismissPan: UIPanGestureRecognizer?

        init(_ parent: NativeZoomableImageView) {
            self.parent = parent
        }

        func viewForZooming(in scrollView: UIScrollView) -> UIView? {
            (scrollView as? ZoomableImageScrollView)?.imageView
        }

        func scrollViewDidZoom(_ scrollView: UIScrollView) {
            (scrollView as? ZoomableImageScrollView)?.centerImageView()
        }

        func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
            if scale < 1.02 {
                scrollView.setZoomScale(1.0, animated: true)
            }
            (scrollView as? ZoomableImageScrollView)?.centerImageView()
        }

        @objc func handleDoubleTap(_ gesture: UITapGestureRecognizer) {
            guard let scrollView else { return }
            if scrollView.zoomScale > 1.05 {
                scrollView.setZoomScale(1.0, animated: true)
                return
            }
            let targetScale: CGFloat = 2.5
            let tapPoint = gesture.location(in: scrollView.imageView)
            let zoomWidth = scrollView.bounds.width / targetScale
            let zoomHeight = scrollView.bounds.height / targetScale
            let zoomRect = CGRect(
                x: tapPoint.x - zoomWidth * 0.5,
                y: tapPoint.y - zoomHeight * 0.5,
                width: zoomWidth,
                height: zoomHeight
            )
            scrollView.zoom(to: zoomRect, animated: true)
        }

        @objc func handleDismissPan(_ gesture: UIPanGestureRecognizer) {
            guard let scrollView else { return }
            let translation = gesture.translation(in: scrollView.window ?? scrollView)
            let velocity = gesture.velocity(in: scrollView.window ?? scrollView)
            switch gesture.state {
            case .changed:
                parent.onSwipeDismissChanged(max(0, translation.y))
            case .ended, .cancelled, .failed:
                parent.onSwipeDismissEnded(max(0, translation.y), max(0, velocity.y))
            default:
                break
            }
        }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard gestureRecognizer === dismissPan, let scrollView, let pan = gestureRecognizer as? UIPanGestureRecognizer else {
                return true
            }
            guard scrollView.zoomScale <= 1.01, !scrollView.isZooming else { return false }
            let velocity = pan.velocity(in: scrollView)
            return velocity.y > 0 && abs(velocity.y) > abs(velocity.x) * 1.15
        }
    }
}

private struct ActivityShareController: UIViewControllerRepresentable {
    let activityItems: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: activityItems, applicationActivities: nil)
    }
    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}

/// Authenticated media cache & downloader for inline chat audio and `/api/agent-files/` links.
@MainActor
final class PlatformAssetDownloader {
    static let shared = PlatformAssetDownloader()
    private init() {}

    func fetchCachedFile(urlString: String, token: String, baseUrl: String) async throws -> URL {
        let resolvedStr = DragonClawHelpers.shared.resolveImageSourceUrl(baseUrl: baseUrl, rawSrc: urlString)
        let targetStr = resolvedStr.isEmpty ? urlString.trimmingCharacters(in: .whitespacesAndNewlines) : resolvedStr
        guard !targetStr.isEmpty else {
            throw URLError(.badURL)
        }

        if targetStr.lowercased().hasPrefix("data:"),
           let commaIdx = targetStr.firstIndex(of: ",") {
            let meta = targetStr[..<commaIdx].lowercased()
            let ext = inferAudioExtension(mimeOrName: meta, fallbackUrl: targetStr)
            let dataPart = String(targetStr[targetStr.index(after: commaIdx)...])
            guard let data = Data(base64Encoded: dataPart, options: .ignoreUnknownCharacters) else {
                throw URLError(.cannotDecodeContentData)
            }
            let dest = try cacheFileURL(forKey: "\(targetStr.prefix(64))#\(data.count)", ext: ext)
            if !FileManager.default.fileExists(atPath: dest.path) {
                try data.write(to: dest, options: .atomic)
            }
            return dest
        }

        let displayName = DragonClawHelpers.shared.extractAgentFileDisplayName(urlOrPath: targetStr, fallback: "audio.mp3")
        let isVideo = ChatAttachment(path: displayName, name: "", mimeType: "", url: "").isVideo
        let explicitExt: String? = isVideo
            ? (displayName as NSString).pathExtension.lowercased()
            : explicitAudioExtension(mimeOrName: displayName, fallbackUrl: targetStr)
        let cacheKey = "\(targetStr)#\(token.prefix(12))"
        if let ext = explicitExt {
            let cachedURL = try cacheFileURL(forKey: cacheKey, ext: ext)
            if let hit = validCachedFile(at: cachedURL) {
                return hit
            }
        } else {
            for candidateExt in ["m4a", "wav", "mp3", "ogg", "aac", "flac", "opus", "webm"] {
                if let cachedURL = try? cacheFileURL(forKey: cacheKey, ext: candidateExt),
                   let hit = validCachedFile(at: cachedURL) {
                    return hit
                }
            }
        }

        var components = URLComponents(string: targetStr)
        if isVideo && DragonClawHelpers.shared.isPlatformAgentFileUrl(rawUrlOrPath: targetStr, baseUrl: baseUrl) {
            let query = components?.percentEncodedQuery ?? ""
            components?.percentEncodedQuery = query.isEmpty ? "fetch=1" : query + "&fetch=1"
        }
        guard let url = components?.url else {
            throw URLError(.badURL)
        }
        var req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 45)
        if !token.isEmpty,
           DragonClawHelpers.shared.shouldAttachBearerAuth(urlString: targetStr, baseUrl: baseUrl) {
            req.setValue(DragonClawHelpers.shared.normalizeBearerHeader(rawToken: token), forHTTPHeaderField: "Authorization")
        }

        let (file, response) = try await URLSession.shared.download(for: req)
        defer { try? FileManager.default.removeItem(at: file) }
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw NSError(
                domain: "PlatformAssetDownloader",
                code: http.statusCode,
                userInfo: [NSLocalizedDescriptionKey: "HTTP \(http.statusCode)"]
            )
        }
        let attributes = try FileManager.default.attributesOfItem(atPath: file.path)
        guard let size = attributes[.size] as? NSNumber, size.int64Value > 0 else {
            throw URLError(.zeroByteResource)
        }
        let responseContentType = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? ""
        let resolvedExt = explicitExt
            ?? explicitAudioExtension(mimeOrName: responseContentType, fallbackUrl: "")
            ?? sniffAudioExtension(fileURL: file)
            ?? "mp3"
        let cachedURL = try cacheFileURL(forKey: cacheKey, ext: resolvedExt)
        if !FileManager.default.fileExists(atPath: cachedURL.path) {
            try FileManager.default.moveItem(at: file, to: cachedURL)
        }
        return cachedURL
    }

    func downloadAndPresentShareSheet(urlString: String, token: String, baseUrl: String, preferredFilename: String? = nil) async {
        do {
            let cachedURL = try await fetchCachedFile(urlString: urlString, token: token, baseUrl: baseUrl)
            let rawPreferred = (preferredFilename ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let baseName = rawPreferred.isEmpty
                ? DragonClawHelpers.shared.extractAgentFileDisplayName(urlOrPath: urlString, fallback: cachedURL.lastPathComponent)
                : rawPreferred
            var suggestedName = sanitizedFilename(baseName)
            let cachedExt = cachedURL.pathExtension
            if !cachedExt.isEmpty && (suggestedName as NSString).pathExtension.isEmpty {
                suggestedName += ".\(cachedExt)"
            }
            let exportDir = FileManager.default.temporaryDirectory.appendingPathComponent("dragonclaw_exports", isDirectory: true)
            try? FileManager.default.createDirectory(at: exportDir, withIntermediateDirectories: true)
            let exportURL = exportDir.appendingPathComponent(suggestedName)
            try? FileManager.default.removeItem(at: exportURL)
            try FileManager.default.copyItem(at: cachedURL, to: exportURL)
            presentShareSheet(items: [exportURL])
        } catch {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
    }

    private func validCachedFile(at url: URL) -> URL? {
        guard FileManager.default.fileExists(atPath: url.path),
              let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
              let size = attrs[.size] as? NSNumber,
              size.intValue > 0 else { return nil }
        return url
    }

    private func explicitAudioExtension(mimeOrName: String, fallbackUrl: String) -> String? {
        let lower = (mimeOrName + " " + fallbackUrl).lowercased()
        for ext in ["mp3", "wav", "m4a", "aac", "ogg", "flac", "opus", "webm"] {
            if lower.contains(".\(ext)") || lower.contains("audio/\(ext)") || lower.contains("audio/x-\(ext)") {
                return ext
            }
        }
        if lower.contains("audio/mpeg") { return "mp3" }
        if lower.contains("audio/mp4") || lower.contains("audio/x-m4a") { return "m4a" }
        return nil
    }

    private func sniffAudioExtension(fileURL: URL) -> String? {
        guard let handle = try? FileHandle(forReadingFrom: fileURL) else { return nil }
        defer { try? handle.close() }
        guard let header = try? handle.read(upToCount: 12), header.count >= 4 else { return nil }
        let bytes = [UInt8](header)
        if bytes.count >= 12,
           bytes[0] == 0x52, bytes[1] == 0x49, bytes[2] == 0x46, bytes[3] == 0x46,
           bytes[8] == 0x57, bytes[9] == 0x41, bytes[10] == 0x56, bytes[11] == 0x45 {
            return "wav"
        }
        if bytes.count >= 8,
           bytes[4] == 0x66, bytes[5] == 0x74, bytes[6] == 0x79, bytes[7] == 0x70 {
            return "m4a"
        }
        if bytes[0] == 0x4F, bytes[1] == 0x67, bytes[2] == 0x67, bytes[3] == 0x53 { return "ogg" }
        if bytes[0] == 0x66, bytes[1] == 0x4C, bytes[2] == 0x61, bytes[3] == 0x43 { return "flac" }
        if bytes[0] == 0x49, bytes[1] == 0x44, bytes[2] == 0x33 { return "mp3" }
        return nil
    }

    private func presentShareSheet(items: [Any]) {
        guard let topVC = Self.topMostViewController() else { return }
        let activity = UIActivityViewController(activityItems: items, applicationActivities: nil)
        if let pop = activity.popoverPresentationController {
            pop.sourceView = topVC.view
            pop.sourceRect = CGRect(x: topVC.view.bounds.midX, y: topVC.view.bounds.maxY - 60, width: 1, height: 1)
        }
        topVC.present(activity, animated: true)
    }

    private static func topMostViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let keyWindow = scenes.flatMap { $0.windows }.first(where: { $0.isKeyWindow }) ?? scenes.first?.windows.first
        var current = keyWindow?.rootViewController
        while let presented = current?.presentedViewController {
            current = presented
        }
        return current
    }

    private func cacheFileURL(forKey key: String, ext: String) throws -> URL {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let folder = base.appendingPathComponent("dragonclaw_media", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let digest = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return folder.appendingPathComponent("\(digest).\(ext)")
    }

    private func inferAudioExtension(mimeOrName: String, fallbackUrl: String) -> String {
        let lower = (mimeOrName + " " + fallbackUrl).lowercased()
        for ext in ["mp3", "wav", "m4a", "aac", "ogg", "flac", "opus", "webm"] {
            if lower.contains(".\(ext)") || lower.contains("audio/\(ext)") {
                return ext
            }
        }
        if lower.contains("audio/mpeg") { return "mp3" }
        if lower.contains("audio/mp4") { return "m4a" }
        return "mp3"
    }

    private func sanitizedFilename(_ raw: String) -> String {
        let cleaned = raw.replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: ":", with: "_")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty ? "audio.mp3" : cleaned
    }
}

/// Shared inline audio playback controller so only one chat audio clip plays at a time.
@Observable
@MainActor
final class ChatAudioPlayerController: NSObject, AVAudioPlayerDelegate {
    static let shared = ChatAudioPlayerController()

    var activeUrl: String?
    var loadingUrl: String?
    var isPlaying: Bool = false
    var currentTime: TimeInterval = 0
    var duration: TimeInterval = 0
    var errorByUrl: [String: String] = [:]

    private var player: AVAudioPlayer?
    private var progressTimer: Timer?
    private var loadTask: Task<Void, Never>?
    private var requestSerial: Int = 0

    private override init() {
        super.init()
    }

    func togglePlay(urlString: String, token: String, baseUrl: String) {
        if loadingUrl == urlString {
            stop()
            return
        }
        if activeUrl == urlString, let existing = player {
            if existing.isPlaying {
                existing.pause()
                isPlaying = false
                stopProgressTimer()
            } else {
                do {
                    try configurePlaybackAudioSession()
                    existing.play()
                    isPlaying = true
                    startProgressTimer()
                } catch {
                    errorByUrl[urlString] = error.localizedDescription
                }
            }
            return
        }

        stop()
        requestSerial += 1
        let expectedSerial = requestSerial
        activeUrl = urlString
        loadingUrl = urlString
        errorByUrl[urlString] = nil

        loadTask = Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let fileURL = try await PlatformAssetDownloader.shared.fetchCachedFile(
                    urlString: urlString,
                    token: token,
                    baseUrl: baseUrl
                )
                guard expectedSerial == self.requestSerial, !Task.isCancelled else { return }
                let audioPlayer = try AVAudioPlayer(contentsOf: fileURL)
                audioPlayer.delegate = self
                audioPlayer.prepareToPlay()
                try self.configurePlaybackAudioSession()
                self.player = audioPlayer
                self.loadingUrl = nil
                self.duration = audioPlayer.duration
                self.currentTime = audioPlayer.currentTime
                if audioPlayer.play() {
                    self.isPlaying = true
                    self.startProgressTimer()
                } else {
                    self.isPlaying = false
                    self.errorByUrl[urlString] = "播放启动失败"
                }
            } catch is CancellationError {
                // Superseded by a newer tap or stop
            } catch {
                guard expectedSerial == self.requestSerial else { return }
                self.loadingUrl = nil
                self.isPlaying = false
                self.errorByUrl[urlString] = error.localizedDescription
            }
        }
    }

    func seek(urlString: String, toFraction fraction: Double) {
        guard activeUrl == urlString, let existing = player, existing.duration > 0 else { return }
        let clamped = min(max(fraction, 0), 1)
        existing.currentTime = existing.duration * clamped
        currentTime = existing.currentTime
    }

    func stop() {
        loadTask?.cancel()
        loadTask = nil
        stopProgressTimer()
        player?.stop()
        player = nil
        loadingUrl = nil
        isPlaying = false
        currentTime = 0
        duration = 0
        activeUrl = nil
    }

    private func configurePlaybackAudioSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .default, options: [])
        try session.setActive(true)
    }

    private func startProgressTimer() {
        stopProgressTimer()
        progressTimer = Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, let p = self.player else { return }
                self.currentTime = p.currentTime
                self.duration = p.duration
                self.isPlaying = p.isPlaying
                if !p.isPlaying {
                    self.stopProgressTimer()
                }
            }
        }
    }

    private func stopProgressTimer() {
        progressTimer?.invalidate()
        progressTimer = nil
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor [weak self] in
            guard let self, self.player === player else { return }
            self.stopProgressTimer()
            self.isPlaying = false
            player.currentTime = 0
            self.currentTime = 0
        }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        Task { @MainActor [weak self] in
            guard let self, self.player === player else { return }
            self.stopProgressTimer()
            self.isPlaying = false
            if let key = self.activeUrl {
                self.errorByUrl[key] = error?.localizedDescription ?? "音频解码失败"
            }
        }
    }
}

struct AuthenticatedAudioPlayerCard: View {
    let urlString: String
    let title: String
    let token: String
    let baseUrl: String
    let palette: DragonClawPalette

    @State private var isExporting = false
    private let controller = ChatAudioPlayerController.shared

    private var displayTitle: String {
        if !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return title
        }
        return DragonClawHelpers.shared.extractAgentFileDisplayName(urlOrPath: urlString, fallback: "语音音频.mp3")
    }

    private var isActive: Bool {
        controller.activeUrl == urlString
    }

    private var isLoading: Bool {
        controller.loadingUrl == urlString
    }

    private var isPlayingNow: Bool {
        isActive && controller.isPlaying
    }

    private var progress: Double {
        guard isActive, controller.duration > 0 else { return 0 }
        return min(max(controller.currentTime / controller.duration, 0), 1)
    }

    private var timeLabel: String {
        guard isActive, controller.duration > 0 else {
            return "点击播放"
        }
        return "\(Self.formatClock(controller.currentTime)) / \(Self.formatClock(controller.duration))"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 11) {
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    controller.togglePlay(urlString: urlString, token: token, baseUrl: baseUrl)
                } label: {
                    ZStack {
                        Circle()
                            .fill(palette.accentStrong)
                            .frame(width: 38, height: 38)
                        if isLoading {
                            ProgressView()
                                .tint(.white)
                                .scaleEffect(0.8)
                        } else {
                            Image(systemName: isPlayingNow ? "pause.fill" : "play.fill")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(.white)
                                .offset(x: isPlayingNow ? 0 : 1)
                        }
                    }
                    .frame(width: 44, height: 44)
                    .contentShape(Circle())
                }
                .buttonStyle(.plain)

                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 6) {
                        Image(systemName: "waveform")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(palette.accentStrong)
                        Text(displayTitle)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(palette.inkPrimary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }

                    GeometryReader { geo in
                        let width = max(geo.size.width, 1)
                        ZStack(alignment: .leading) {
                            Capsule()
                                .fill(palette.hairLine.opacity(palette.isDark ? 0.9 : 1))
                                .frame(height: 5)
                            Capsule()
                                .fill(palette.accentStrong)
                                .frame(width: max(width * progress, isActive && controller.duration > 0 ? 6 : 0), height: 5)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
                        .contentShape(Rectangle())
                        .gesture(
                            DragGesture(minimumDistance: 0)
                                .onChanged { value in
                                    guard isActive, controller.duration > 0 else { return }
                                    controller.seek(urlString: urlString, toFraction: Double(value.location.x / width))
                                }
                        )
                    }
                    .frame(height: 16)

                    HStack {
                        if let err = controller.errorByUrl[urlString], !err.isEmpty {
                            Text(err)
                                .font(.system(size: 11))
                                .foregroundStyle(.red)
                                .lineLimit(1)
                        } else {
                            Text(timeLabel)
                                .font(.system(size: 11, weight: .medium).monospacedDigit())
                                .foregroundStyle(palette.inkMuted)
                        }
                        Spacer()
                    }
                }

                Button {
                    guard !isExporting else { return }
                    isExporting = true
                    Task { @MainActor in
                        await PlatformAssetDownloader.shared.downloadAndPresentShareSheet(
                            urlString: urlString,
                            token: token,
                            baseUrl: baseUrl,
                            preferredFilename: displayTitle
                        )
                        isExporting = false
                    }
                } label: {
                    Group {
                        if isExporting {
                            ProgressView()
                                .scaleEffect(0.75)
                        } else {
                            Image(systemName: "arrow.down.circle")
                                .font(.system(size: 18, weight: .medium))
                                .foregroundStyle(palette.inkSecondary)
                        }
                    }
                    .frame(width: 36, height: 36)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("下载音频")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(palette.elevatedSurface.opacity(palette.isDark ? 0.85 : 0.92), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(isPlayingNow ? palette.accentStrong.opacity(0.45) : palette.hairLine, lineWidth: isPlayingNow ? 1 : 0.75)
        )
    }

    private static func formatClock(_ seconds: TimeInterval) -> String {
        guard seconds.isFinite && seconds >= 0 else { return "00:00" }
        let total = Int(seconds.rounded(.down))
        return String(format: "%02d:%02d", total / 60, total % 60)
    }
}
