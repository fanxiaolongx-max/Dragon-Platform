import SwiftUI
import UIKit

/// Read-only text with the native selection handles. SwiftUI's `.textSelection` can only copy a whole `Text` on iOS.
struct SelectableTextView: UIViewRepresentable {
    let attributedText: NSAttributedString
    var lineLimit: Int = 0
    /// Takes the full offered width; otherwise the view is only as wide as its text.
    var fillsWidth: Bool = true
    /// Rendered Markdown carries layout characters (marker tabs, code padding) that must not reach the clipboard.
    var isMarkdown: Bool = false

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> SelectableUITextView {
        let view = SelectableUITextView(frame: .zero, textContainer: nil)
        view.isEditable = false
        view.isSelectable = true
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.linkTextAttributes = [:]
        view.textDragInteraction?.isEnabled = false
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.delegate = context.coordinator
        return view
    }

    func updateUIView(_ view: SelectableUITextView, context: Context) {
        let coordinator = context.coordinator
        coordinator.openURL = context.environment.openURL
        view.isMarkdown = isMarkdown

        if view.textContainer.maximumNumberOfLines != lineLimit {
            view.textContainer.maximumNumberOfLines = lineLimit
            view.textContainer.lineBreakMode = lineLimit > 0 ? .byTruncatingTail : .byWordWrapping
            coordinator.measured = nil
        }

        // Compare with what was last assigned: UITextView rewrites fonts in its own copy.
        guard coordinator.assigned?.isEqual(to: attributedText) != true else { return }
        let selection = view.selectedRange
        let previous = coordinator.assigned?.string ?? ""
        coordinator.assigned = attributedText
        coordinator.measured = nil
        view.attributedText = attributedText
        // A streaming reply only grows at the end, so an existing selection still marks the same words.
        if selection.length > 0, attributedText.string.hasPrefix(previous) {
            view.selectedRange = selection
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: SelectableUITextView, context: Context) -> CGSize? {
        let offered = proposal.width ?? .infinity
        guard offered > 1 else { return CGSize(width: 0, height: 1) }
        let isBounded = offered.isFinite && offered < 10_000
        let width = isBounded ? offered : 10_000
        if let measured = context.coordinator.measured, measured.width == width { return measured.size }

        let fitted = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        let size = CGSize(
            width: isBounded && fillsWidth ? width : min(ceil(fitted.width), width),
            height: ceil(fitted.height)
        )
        context.coordinator.measured = (width, size)
        return size
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var assigned: NSAttributedString?
        var measured: (width: CGFloat, size: CGSize)?
        var openURL: OpenURLAction?

        func textView(
            _ textView: UITextView,
            primaryActionFor textItem: UITextItem,
            defaultAction: UIAction
        ) -> UIAction? {
            guard case .link(let url) = textItem.content, let openURL else { return defaultAction }
            return UIAction { _ in openURL(url) }
        }
    }
}

extension SelectableTextView {
    init(
        _ text: String,
        size: CGFloat,
        color: Color,
        lineSpacing: CGFloat = 0,
        monospaced: Bool = false,
        lineLimit: Int = 0,
        fillsWidth: Bool = true
    ) {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = lineSpacing
        self.init(
            attributedText: NSAttributedString(string: text, attributes: [
                .font: monospaced
                    ? UIFont.monospacedSystemFont(ofSize: size, weight: .regular)
                    : UIFont.systemFont(ofSize: size),
                .foregroundColor: UIColor(color),
                .paragraphStyle: paragraph
            ]),
            lineLimit: lineLimit,
            fillsWidth: fillsWidth
        )
    }
}

final class SelectableUITextView: UITextView {
    /// The view that currently shows a selection; the side drawer must not steal drags of its handles.
    private(set) static weak var focused: SelectableUITextView?

    var isMarkdown = false

    static func isSelecting(at windowPoint: CGPoint) -> Bool {
        guard let view = focused, view.window != nil, view.selectedRange.length > 0 else { return false }
        // The round handles stick out of the text on every side.
        return view.convert(view.bounds, to: nil).insetBy(dx: -28, dy: -28).contains(windowPoint)
    }

    override func becomeFirstResponder() -> Bool {
        let became = super.becomeFirstResponder()
        if became { Self.focused = self }
        return became
    }

    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned, Self.focused === self { Self.focused = nil }
        return resigned
    }

    override func copy(_ sender: Any?) {
        guard isMarkdown, selectedRange.length > 0 else {
            super.copy(sender)
            return
        }
        UIPasteboard.general.string = (text as NSString)
            .substring(with: selectedRange)
            .replacingOccurrences(of: "\u{202F}", with: "")
            .replacingOccurrences(of: "\u{2028}", with: "\n")
            .replacingOccurrences(of: "\t", with: " ")
    }
}
