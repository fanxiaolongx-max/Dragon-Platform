// Claude Desktop accessibility helper. Compiled on first use by claude-ax.js.
// It only reads the Claude window or performs one small action per call; every
// decision (which session, is the target confirmed, draft/busy checks, did the
// text land) is made in Node so it can be tested without a desktop.
// Usage: claude-ax <command> [json-argument]; prints one JSON object.
import AppKit
import ApplicationServices
import CryptoKit
import Foundation

// The shared accessibility transport only addresses these three desktop clients.
let bundleIds = ["codex": "com.openai.codex", "antigravity": "com.google.antigravity"]
let bundleId = bundleIds[ProcessInfo.processInfo.environment["DRAGON_AX_APP"] ?? ""] ?? "com.anthropic.claudefordesktop"
let keptRoles: Set<String> = ["AXButton", "AXHeading", "AXTextArea", "AXRadioButton", "AXPopUpButton", "AXMenuItem", "AXMenuItemRadio"]

func emit(_ value: [String: Any]) -> Never {
    let data = (try? JSONSerialization.data(withJSONObject: value)) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data)
    exit(0)
}
func fail(_ code: String, _ message: String) -> Never { emit(["ok": false, "code": code, "error": message]) }

func attr(_ element: AXUIElement, _ name: String) -> AnyObject? {
    var value: AnyObject?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func text(_ element: AXUIElement, _ name: String) -> String {
    if let s = attr(element, name) as? String { return s }
    if let n = attr(element, name) as? NSNumber { return n.stringValue }
    return ""
}

func claudeApp() -> NSRunningApplication? {
    NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first
}
func windowTitleMatches(_ windowTitle: String, expected: String) -> Bool {
    if expected.isEmpty || windowTitle == expected { return true }
    for suffix in [" — Claude", " - Claude", " — Claude Code", " - Claude Code", " — Codex", " - Codex", " — ChatGPT", " - ChatGPT"] {
        if windowTitle == expected + suffix { return true }
    }
    return false
}
func windowSessionHeading(_ window: AXUIElement) -> String {
    return collect(window, roles: ["AXHeading"]).first { _, item in
        let desc = item["desc"] as? String ?? ""
        let title = item["title"] as? String ?? ""
        return !desc.isEmpty && (title.isEmpty || title == desc)
    }?.1["desc"] as? String ?? ""
}
func windowMatchesTarget(_ window: AXUIElement, expected: String) -> Bool {
    if expected.isEmpty { return true }
    let winTitle = text(window, kAXTitleAttribute)
    if windowTitleMatches(winTitle, expected: expected) { return true }
    let genericTitles: Set<String> = ["Claude", "Claude Code", "Codex", "ChatGPT"]
    if genericTitles.contains(winTitle) {
        let heading = windowSessionHeading(window)
        if !heading.isEmpty { return heading == expected }
        let wt = webAreaTitle(window)
        if !wt.isEmpty { return windowTitleMatches(wt, expected: expected) }
        return true
    }
    let heading = windowSessionHeading(window)
    if !heading.isEmpty && heading == expected { return true }
    return false
}
func mainWindow(_ app: NSRunningApplication, title: String? = nil) -> AXUIElement? {
    let root = AXUIElementCreateApplication(app.processIdentifier)
    let windows = (attr(root, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    if let title = title, !title.isEmpty {
        if let match = windows.first(where: { windowTitleMatches(text($0, kAXTitleAttribute), expected: title) }) {
            AXUIElementPerformAction(match, kAXRaiseAction as CFString)
            return match
        }
    }
    if let main = attr(root, kAXMainWindowAttribute) as! AXUIElement? {
        AXUIElementPerformAction(main, kAXRaiseAction as CFString)
        return main
    }
    if let first = windows.first {
        AXUIElementPerformAction(first, kAXRaiseAction as CFString)
        return first
    }
    return nil
}

// Depth-first walk collecting the roles the Node side understands, in screen order.
func collect(_ window: AXUIElement, includeText: Bool = false, roles: Set<String> = keptRoles) -> [(AXUIElement, [String: Any])] {
    var out: [(AXUIElement, [String: Any])] = []
    var stack: [AXUIElement] = [window]
    var visited = 0
    while let element = stack.popLast(), visited < 20000 {
        visited += 1
        let role = text(element, kAXRoleAttribute)
        if roles.contains(role) || includeText {
            var item: [String: Any] = ["role": role, "title": text(element, kAXTitleAttribute), "desc": text(element, kAXDescriptionAttribute)]
            if role == "AXTextArea" || role == "AXRadioButton" || role == "AXStaticText" { item["value"] = String(text(element, kAXValueAttribute).prefix(20000)) }
            if let enabled = attr(element, kAXEnabledAttribute) as? Bool { item["enabled"] = enabled }
            out.append((element, item))
        }
        if let children = attr(element, kAXChildrenAttribute) as? [AXUIElement] { stack.append(contentsOf: children.reversed()) }
    }
    return out
}
func webAreaTitle(_ window: AXUIElement) -> String {
    var stack: [AXUIElement] = [window]
    var visited = 0
    while let element = stack.popLast(), visited < 20000 {
        visited += 1
        if text(element, kAXRoleAttribute) == "AXWebArea" {
            let t = text(element, kAXTitleAttribute)
            if !t.isEmpty { return t }
        }
        if let children = attr(element, kAXChildrenAttribute) as? [AXUIElement] { stack.append(contentsOf: children.reversed()) }
    }
    return ""
}

// Antigravity's page is served locally and its address names the open conversation.
func localPath(_ element: AXUIElement) -> String {
    guard let url = attr(element, "AXURL") as? URL, ["127.0.0.1", "localhost"].contains(url.host ?? "") else { return "" }
    return url.path
}
func webAreaPath(_ window: AXUIElement) -> String {
    let paths = collect(window, roles: ["AXWebArea"]).map { localPath($0.0) }.filter { !$0.isEmpty }
    return paths.count == 1 ? paths[0] : ""
}

func requireWindow(targetTitle: String? = nil) -> (NSRunningApplication, AXUIElement) {
    guard AXIsProcessTrusted() else { fail("AX_PERMISSION", "需要在“系统设置 → 隐私与安全性 → 辅助功能”中允许运行平台服务的程序") }
    guard let app = claudeApp() else { fail("DESKTOP_UNAVAILABLE", "Claude 桌面未运行") }
    guard let window = mainWindow(app, title: targetTitle) else { fail("DESKTOP_UNAVAILABLE", "Claude 桌面没有打开的窗口") }
    return (app, window)
}
// NSWorkspace only refreshes the frontmost app while the run loop turns, so waits spin it.
func pause(_ seconds: Double) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }
func frontmostId() -> String { pause(0.01); return NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "" }
func activate(_ bundle: String) {
    if bundle.isEmpty || bundle == bundleId { return }
    NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first?.activate()
}
func waitFrontmost(_ app: NSRunningApplication) -> Bool {
    for i in 0..<50 {
        if frontmostId() == bundleId { return true }
        if i % 10 == 0 { app.activate() }
        pause(0.1)
    }
    return false
}
// Chromium may initially expose only its outer HTML container while the app is
// in the background. Activate first and wait for actual controls, so a cold AX
// tree is not mistaken for a missing sidebar conversation. No typing occurs.
func prepareWindow(targetTitle: String? = nil) -> (NSRunningApplication, AXUIElement, String) {
    let (app, _) = requireWindow(targetTitle: targetTitle)
    let previous = frontmostId()
    // Existing OS permission does not initialize Electron's web accessibility
    // tree. This is Electron's documented assistive-technology entry point:
    // https://www.electronjs.org/docs/latest/tutorial/accessibility
    let root = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    guard waitFrontmost(app) else { activate(previous); fail("DESKTOP_FOCUS", "无法把 Claude 切到前台") }
    for _ in 0..<30 {
        if let window = mainWindow(app, title: targetTitle) {
            let items = collect(window)
            if items.contains(where: { $0.1["role"] as? String == "AXTextArea" }) && items.contains(where: { $0.1["role"] as? String == "AXButton" }) {
                AXUIElementPerformAction(window, kAXRaiseAction as CFString)
                return (app, window, previous)
            }
        }
        pause(0.1)
    }
    activate(previous)
    fail("DESKTOP_UI_NOT_READY", "Claude 界面尚未提供会话控件，未输入任何内容；请等待界面加载后重试")
}
// Claude's sidebar ignores the synthetic AXPress, so a session row gets a real
// mouse click — only after a hit test proves that point belongs to that row.
func frame(_ element: AXUIElement) -> CGRect? {
    guard let p = attr(element, kAXPositionAttribute), let z = attr(element, kAXSizeAttribute) else { return nil }
    var point = CGPoint.zero, size = CGSize.zero
    AXValueGetValue(p as! AXValue, .cgPoint, &point)
    AXValueGetValue(z as! AXValue, .cgSize, &size)
    return CGRect(origin: point, size: size)
}
func owns(_ row: AXUIElement, _ point: CGPoint) -> Bool {
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit) == .success, var node = hit else { return false }
    for _ in 0..<25 {
        if CFEqual(node, row) { return true }
        guard let parent = attr(node, kAXParentAttribute) else { return false }
        node = parent as! AXUIElement
    }
    return false
}
func hitsSameApp(_ point: CGPoint, pid: pid_t) -> Bool {
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit) == .success, let node = hit else { return false }
    var hitPid: pid_t = 0
    return AXUIElementGetPid(node, &hitPid) == .success && hitPid == pid
}
func candidatePoints(in box: CGRect, fractions: [CGFloat] = [0.5, 0.25, 0.75, 0.15, 0.85]) -> [CGPoint] {
    guard box.width > 4, box.height > 4 else { return [] }
    let insetX = min(12.0, box.width * 0.15)
    let minX = box.minX + insetX, maxX = box.maxX - insetX
    let span = max(0, maxX - minX)
    return fractions.map { f in CGPoint(x: minX + span * f, y: box.midY) }
}
func safeClickPoint(for element: AXUIElement, app: NSRunningApplication, window: AXUIElement, allowSameAppPortal: Bool = false, fractions: [CGFloat] = [0.5, 0.25, 0.75, 0.15, 0.85]) -> CGPoint? {
    func findPoint() -> CGPoint? {
        guard let box = frame(element), box.width > 4, box.height > 4 else { return nil }
        let pts = candidatePoints(in: box, fractions: fractions)
        if let exact = pts.first(where: { owns(element, $0) }) { return exact }
        // Chromium/Electron Radix UI Portals do not respect CSS z-index in macOS
        // AXUIElementCopyElementAtPosition, so hits fall through to Claude's own
        // background nodes while still accurately reporting foreign apps covering the pixel.
        if allowSameAppPortal, let sameApp = pts.first(where: { hitsSameApp($0, pid: app.processIdentifier) }) { return sameApp }
        return nil
    }
    if let pt = findPoint() { return pt }
    // Auto-recover from transient window occlusion: re-activate and re-raise the target window once.
    AXUIElementPerformAction(element, "AXScrollToVisible" as CFString)
    app.activate()
    AXUIElementPerformAction(window, kAXRaiseAction as CFString)
    pause(0.15)
    return findPoint()
}
func click(_ point: CGPoint) {
    let saved = CGEvent(source: nil)?.location
    let source = CGEventSource(stateID: .combinedSessionState)
    for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
        CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
        pause(0.04)
    }
    if let saved = saved { CGWarpMouseCursorPosition(saved) }
}
func key(_ code: CGKeyCode, command: Bool = false) {
    let source = CGEventSource(stateID: .combinedSessionState)
    for down in [true, false] {
        let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
        if command { event?.flags = .maskCommand }
        event?.post(tap: .cghidEventTap)
        usleep(20_000)
    }
}

// Only the observed session-suggestion card is actionable. Never expose arbitrary
// buttons (permissions, account settings, deletion, etc.) as remote choices.
func label(_ item: [String: Any]) -> String {
    for key in ["title", "desc", "value"] {
        if let value = item[key] as? String, !value.isEmpty { return value }
    }
    return ""
}
func sessionWindow(_ title: String) -> AXUIElement? {
    guard AXIsProcessTrusted(), let app = claudeApp() else { return nil }
    let root = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    let windows = (attr(root, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    let matches = windows.filter { window in
        collect(window).contains { _, item in
            item["role"] as? String == "AXHeading" && item["desc"] as? String == title && ((item["title"] as? String ?? "").isEmpty || (item["title"] as? String ?? "") == title)
        }
    }
    return matches.count == 1 ? matches[0] : nil
}
func sessionChoice(_ window: AXUIElement) -> (String, [(AXUIElement, String)])? {
    let prompts = collect(window, includeText: true).filter { _, item in
        guard item["role"] as? String == "AXStaticText" else { return false }
        let s = label(item)
        return s.hasPrefix("要在单独的会话中启动吗？") || s.hasPrefix("Start in a separate session?")
    }
    guard prompts.count == 1 else { return nil }
    var parent = prompts[0].0
    for _ in 0..<5 {
        guard let next = attr(parent, kAXParentAttribute) else { return nil }
        parent = next as! AXUIElement
        let items = collect(parent, includeText: true)
        let buttons = items.filter { $0.1["role"] as? String == "AXButton" }
        for labels in [["在此处操作", "新建会话"], ["Work here", "New session"]] {
            let choices = labels.map { wanted in buttons.filter { label($0.1) == wanted && ($0.1["enabled"] as? Bool ?? true) } }
            if choices.allSatisfy({ $0.count == 1 }) {
                let prompt = items.filter { $0.1["role"] as? String == "AXStaticText" }.map { label($0.1) }.joined(separator: "\n")
                return (prompt, choices.enumerated().map { (i, matches) in (matches[0].0, labels[i]) })
            }
        }
    }
    return nil
}

// The quota popover accepts AXPress in the background. Never use the sending
// helpers here: they raise windows and inject global input.
func usagePanel() -> [String: Any] {
    guard bundleId == "com.anthropic.claudefordesktop", AXIsProcessTrusted(), let app = claudeApp() else { return [:] }
    let root = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    AXUIElementSetMessagingTimeout(root, 1)
    let originalFront = frontmostId()
    let usageLabels: Set<String> = ["用量", "Usage"]
    func contents(_ node: AXUIElement) -> [(AXUIElement, [String: Any])] { collect(node, includeText: true) }
    func controls(_ window: AXUIElement) -> [(AXUIElement, [String: Any])] {
        collect(window, roles: ["AXButton", "AXPopUpButton", "AXLink"])
    }
    func parent(_ node: AXUIElement) -> AXUIElement? {
        guard let value = attr(node, kAXParentAttribute), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }
    func currentWindow() -> AXUIElement? {
        if let main = attr(root, kAXMainWindowAttribute) { return (main as! AXUIElement) }
        let windows = (attr(root, kAXWindowsAttribute) as? [AXUIElement]) ?? []
        return windows.count == 1 ? windows.first : nil
    }
    func usageButton(in items: [(AXUIElement, [String: Any])]) -> AXUIElement? {
        let buttons = items.filter { _, item in
            guard ["AXPopUpButton", "AXButton"].contains(item["role"] as? String ?? ""), item["enabled"] as? Bool != false else { return false }
            let title = label(item)
            return usageLabels.contains(title) || title.hasPrefix("用量：") || title.hasPrefix("用量:") || title.hasPrefix("Usage:")
        }
        return buttons.count == 1 ? buttons[0].0 : nil
    }
    func panel(in items: [(AXUIElement, [String: Any])]) -> AXUIElement? {
        let links = items.filter { node, item in
            guard item["role"] as? String == "AXLink", let url = attr(node, "AXURL") as? URL else { return false }
            return url.scheme == "https" && url.host == "claude.ai" && url.path == "/settings/usage"
        }
        guard links.count == 1 else { return nil }
        var node = links[0].0
        for _ in 0..<4 {
            guard let next = parent(node) else { return nil }
            if text(next, kAXRoleAttribute) == "AXGroup",
               usageLabels.contains(text(next, kAXTitleAttribute)) || usageLabels.contains(text(next, kAXDescriptionAttribute)) { return next }
            node = next
        }
        return nil
    }
    func measurement(_ panel: AXUIElement) -> [String: Any] {
        let items = contents(panel)
        let labels: [String: String] = [
            "5 小时限额": "five_hour", "5-hour limit": "five_hour", "5-hour session limit": "five_hour", "Current session": "five_hour",
            "每周 · 所有模型": "seven_day", "Weekly · All models": "seven_day",
            "每周 · Opus": "seven_day_opus", "Weekly · Opus": "seven_day_opus",
            "每周 · Sonnet": "seven_day_sonnet", "Weekly · Sonnet": "seven_day_sonnet",
            "用量额度": "extra_usage", "Usage credits": "extra_usage", "Extra usage": "extra_usage"
        ]
        let plans: Set<String> = ["Free", "Pro", "Max", "Ultra", "Team", "Business", "Enterprise"]
        var result: [String: Any] = [:]
        var readings: [String: [[String: Any]]] = [:]
        var rowText: [String] = []
        for (node, item) in items {
            let role = item["role"] as? String
            if role == "AXStaticText" { rowText.append(label(item)) }
            guard role == "AXLevelIndicator" else { continue }
            // Chromium exposes labels, details, and meters as siblings in read order.
            let cells = rowText
            rowText.removeAll()
            let title = label(item)
            guard let id = labels[title], let value = attr(node, kAXValueAttribute) as? NSNumber,
                  value.doubleValue.isFinite, value.doubleValue >= 0, value.doubleValue <= 100 || id == "extra_usage" else { continue }
            var reading: [String: Any] = ["usedPercent": value]
            if let labelIndex = cells.lastIndex(of: title) {
                let details = cells.suffix(from: labelIndex + 1).filter { value in
                    if id == "extra_usage" { return value.contains("已用") || value.contains(" used") || value.hasPrefix("Used ") }
                    return value.contains("重置") || value.lowercased().hasPrefix("resets ")
                }
                if details.count == 1 { reading["detail"] = details[0] }
            }
            readings[id, default: []].append(reading)
        }
        result["readings"] = readings.compactMapValues { $0.count == 1 ? $0[0] : nil }
        let planLabels = Set(items.compactMap { _, item -> String? in
            let value = label(item)
            return item["role"] as? String == "AXStaticText" && plans.contains(value) ? value : nil
        })
        if planLabels.count == 1 { result["plan"] = planLabels.first }
        return result
    }
    guard let window = currentWindow(), attr(window, kAXMinimizedAttribute) as? Bool != true else { return [:] }
    for _ in 0..<12 {
        let items = controls(window)
        if let visible = panel(in: items) { return measurement(visible) }
        if let button = usageButton(in: items) {
            guard originalFront != bundleId, frontmostId() == originalFront,
                  attr(button, "AXExpanded") as? Bool == false,
                  AXUIElementPerformAction(button, kAXPressAction as CFString) == .success else { return [:] }
            defer {
                // Leave an already-open panel alone, and yield if the user switched to Claude.
                if frontmostId() != bundleId, attr(button, "AXExpanded") as? Bool == true {
                    AXUIElementPerformAction(button, kAXPressAction as CFString)
                }
            }
            for _ in 0..<12 {
                pause(0.1)
                if let opened = panel(in: controls(window)) {
                    let data = measurement(opened)
                    if let readings = data["readings"] as? [String: Any], !readings.isEmpty { return data }
                }
            }
            return [:]
        }
        pause(0.1)
    }
    return [:]
}

let args = CommandLine.arguments
let command = args.count > 1 ? args[1] : "snapshot"
let argument: [String: Any] = args.count > 2 ? ((try? JSONSerialization.jsonObject(with: Data(args[2].utf8))) as? [String: Any] ?? [:]) : [:]

switch command {
case "usage":
    emit(["ok": true, "usage": usagePanel()])
case "models", "set-model":
    let expected = argument["windowTitle"] as? String
    let (app, window, previous) = prepareWindow(targetTitle: expected)
    if let expected = expected, !expected.isEmpty, !windowMatchesTarget(window, expected: expected) {
        activate(previous); fail("DESKTOP_TARGET_UNCONFIRMED", "模型切换目标窗口已变化，未发送")
    }
    let modelPattern = "^(?:(?:Claude )?(?:Opus|Sonnet|Haiku|Fable) [0-9]|GPT[- ]|gpt[- ])"
    func isModel(_ s: String) -> Bool { s.range(of: modelPattern, options: .regularExpression) != nil }
    func normalized(_ s: String) -> String { s.lowercased().replacingOccurrences(of: "[^a-z0-9.]", with: "", options: .regularExpression) }
    func modelButton() -> AXUIElement? {
        let buttons = collect(window).filter { _, item in
            let s = label(item)
            return ["AXButton", "AXPopUpButton"].contains(item["role"] as? String ?? "") &&
                (s.hasPrefix("模型：") || s == "模型" || s.hasPrefix("选择模型") || s == "Model" || s.hasPrefix("Model:") || s.hasPrefix("Select model") || isModel(s))
        }
        return buttons.count == 1 ? buttons[0].0 : nil
    }
    func options() -> [(AXUIElement, String)] {
        return collect(window, includeText: true).compactMap { node, item in
            let role = item["role"] as? String ?? ""
            guard role.contains("MenuItem") || role == "AXRadioButton", item["enabled"] as? Bool != false else { return nil }
            // Accessible option names may include explanatory copy. Prefer the
            // model's own text node rather than treating that copy as its ID.
            let child = collect(node, includeText: true).first { $0.1["role"] as? String == "AXStaticText" && isModel(label($0.1)) }
            let s = child.map { label($0.1) } ?? label(item)
            guard isModel(s) else { return nil }
            let clean = s
                .replacingOccurrences(of: " 需要使用额度", with: "")
                .replacingOccurrences(of: " 需要用量额度", with: "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            return (node, clean)
        }
    }
    func readbackMatches(_ wanted: String) -> Bool {
        let readback = modelButton().map { node in text(node, kAXTitleAttribute) + text(node, kAXDescriptionAttribute) + collect(node, includeText: true).filter { $0.1["role"] as? String == "AXStaticText" }.map { label($0.1) }.joined(separator: " ") } ?? ""
        let value = normalized(readback), target = normalized(wanted)
        guard !target.isEmpty, let r = value.range(of: target) else { return false }
        // Opus 5 is not Opus 5.5. Do not accept a version-prefix readback.
        return r.upperBound == value.endIndex || !".0123456789".contains(value[r.upperBound])
    }
    guard let button = modelButton() else { activate(previous); fail("DESKTOP_MODEL_UNAVAILABLE", "未找到唯一的原生模型选择器") }
    // Open the native model menu: prefer occlusion-free AXPress first, then fall back to an auto-raised multi-point click.
    var choices: [(AXUIElement, String)] = []
    if AXUIElementPerformAction(button, kAXPressAction as CFString) == .success {
        pause(0.24)
        choices = options()
    }
    if choices.isEmpty {
        // Dismiss any stale internal popover and try clicking an unobstructed point on the model button.
        if let pt = safeClickPoint(for: button, app: app, window: window, allowSameAppPortal: true) {
            click(pt)
            pause(0.24)
            choices = options()
        } else {
            key(53); pause(0.12)
            if let freshBtn = modelButton(), let pt = safeClickPoint(for: freshBtn, app: app, window: window, allowSameAppPortal: true) {
                click(pt)
                pause(0.24)
                choices = options()
            } else {
                activate(previous); fail("DESKTOP_MODEL_UNAVAILABLE", "原生模型选择器被遮挡，已尝试自动处理仍无法打开，请关闭置顶弹窗后重试")
            }
        }
    }
    let wanted = argument["model"] as? String ?? ""
    let more = collect(window, includeText: true).first { ["更多模型", "More models"].contains(label($0.1)) }
    if let more = more, (command == "models" || !choices.contains(where: { normalized($0.1) == normalized(wanted) })) {
        AXUIElementPerformAction(more.0, kAXPressAction as CFString)
        AXUIElementSetAttributeValue(more.0, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        key(124)
        pause(0.22)
        choices += options()
    }
    if command == "models" {
        let names = Array(Set(choices.map { $0.1 })).sorted()
        key(53); key(53); activate(previous)
        emit(["ok": true, "models": names.map { ["id": $0, "name": $0] }])
    }
    let matches = choices.filter { normalized($0.1) == normalized(wanted) }
    // Main-menu items may be seen again after opening a submenu. Deduplicate AX nodes.
    var unique: [(AXUIElement, String)] = []
    for m in matches { if !unique.contains(where: { CFEqual($0.0, m.0) }) { unique.append(m) } }
    if let expected = expected, !expected.isEmpty, !windowMatchesTarget(window, expected: expected) {
        key(53); key(53); activate(previous); fail("DESKTOP_TARGET_UNCONFIRMED", "模型切换目标窗口已变化，未发送")
    }
    guard unique.count == 1 else {
        key(53); key(53); activate(previous); fail("DESKTOP_MODEL_UNAVAILABLE", "原生客户端未提供这个模型，消息未发送")
    }
    // Tier 1: Direct AXPress on the AXMenuItem — bypasses both external window occlusion
    // and Chromium's Radix Portal hit-test fall-through bug completely.
    var confirmed = false
    if AXUIElementPerformAction(unique[0].0, kAXPressAction as CFString) == .success {
        pause(0.24)
        confirmed = readbackMatches(wanted)
    }
    // Tier 2: Keyboard focus + Return — also completely immune to screen occlusion.
    if !confirmed {
        AXUIElementSetAttributeValue(unique[0].0, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        pause(0.06)
        if frontmostId() == bundleId {
            key(36)
            pause(0.24)
            confirmed = readbackMatches(wanted)
        }
    }
    // Tier 3: Occlusion-aware multi-point click (with Chromium portal z-index awareness;
    // still refuses to click through a foreign app's window).
    if !confirmed {
        if let pt = safeClickPoint(for: unique[0].0, app: app, window: window, allowSameAppPortal: true) {
            click(pt)
            pause(0.24)
            confirmed = readbackMatches(wanted)
        }
    }
    key(53); key(53)
    if !confirmed { confirmed = readbackMatches(wanted) }
    activate(previous)
    guard confirmed else { fail("DESKTOP_MODEL_UNCONFIRMED", "模型选择未通过读回确认，消息未发送") }
    emit(["ok": true])
case "interaction", "choose":
    let title = argument["title"] as? String ?? ""
    guard !title.isEmpty, let window = sessionWindow(title) else {
        if command == "interaction" { emit(["ok": true, "available": false]) }
        fail("DESKTOP_TARGET_UNCONFIRMED", "请在 Claude 桌面打开对应会话，当前无法唯一确认目标")
    }
    if command == "interaction" {
        guard let choice = sessionChoice(window) else { emit(["ok": true, "available": true, "pending": NSNull()]) }
        emit(["ok": true, "available": true, "pending": ["prompt": choice.0, "options": choice.1.map { $0.1 }]])
    }
    let previous = frontmostId()
    guard let app = claudeApp(), waitFrontmost(app) else { activate(previous); fail("DESKTOP_FOCUS", "无法激活 Claude") }
    AXUIElementPerformAction(window, kAXRaiseAction as CFString)
    pause(0.1)
    // Re-read after activation. Do not click a stale card or a button elsewhere.
    guard let fresh = sessionWindow(title), CFEqual(window, fresh),
          let choice = sessionChoice(fresh), choice.0 == argument["prompt"] as? String,
          let option = choice.1.first(where: { $0.1 == argument["option"] as? String }),
          frontmostId() == bundleId else {
        activate(previous); fail("DESKTOP_CHOICE_STALE", "Claude 的问题或目标已变化，请刷新后重新选择")
    }
    // Prefer occlusion-free AXPress first, then fall back to an unobstructed click point.
    var clicked = AXUIElementPerformAction(option.0, kAXPressAction as CFString) == .success
    if clicked {
        for _ in 0..<8 {
            pause(0.1)
            if sessionChoice(fresh)?.0 != choice.0 {
                activate(previous); emit(["ok": true, "status": "accepted"])
            }
        }
    }
    guard let pt = safeClickPoint(for: option.0, app: app, window: fresh, allowSameAppPortal: true) else {
        activate(previous); fail("DESKTOP_CHOICE_STALE", "Claude 的问题或目标已变化或被遮挡，请刷新后重新选择")
    }
    click(pt)
    for _ in 0..<15 {
        pause(0.1)
        if sessionChoice(fresh)?.0 != choice.0 {
            activate(previous); emit(["ok": true, "status": "accepted"])
        }
    }
    activate(previous)
    fail("DESKTOP_CHOICE_UNCONFIRMED", "已点击但尚未确认选择生效，请检查 Claude 后刷新，避免重复操作")
case "status":
    emit(["ok": true, "trusted": AXIsProcessTrusted(), "running": claudeApp() != nil])
case "snapshot":
    let (_, window) = requireWindow()
    emit(["ok": true, "frontmost": frontmostId() == bundleId, "windowTitle": text(window, kAXTitleAttribute), "webTitle": webAreaTitle(window), "webPath": bundleId == "com.google.antigravity" ? webAreaPath(window) : "", "elements": collect(window).map { $0.1 }])
case "prepare":
    let (_, _, previous) = prepareWindow()
    emit(["ok": true, "previous": previous])
case "submit-text":
    let (app, window) = requireWindow()
    let expected = argument["text"] as? String ?? ""
    let normalize: (String) -> String = {
        $0.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "\n{2,}", with: "\n", options: .regularExpression)
            .replacingOccurrences(of: "([ \\t]+)\\n", with: "\n$1", options: .regularExpression)
    }
    let matches = collect(window).filter { $0.1["role"] as? String == "AXTextArea" && normalize($0.1["value"] as? String ?? "") == normalize(expected) }
    guard !expected.isEmpty, matches.count == 1 else { fail("DESKTOP_TARGET_UNCONFIRMED", "桌面输入框与新会话问题不一致，未发送") }
    let previous = frontmostId()
    guard waitFrontmost(app) else { fail("DESKTOP_FOCUS", "无法激活桌面客户端") }
    AXUIElementSetAttributeValue(matches[0].0, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    if let route = argument["route"] as? String, webAreaPath(window) != route { activate(previous); fail("DESKTOP_TARGET_UNCONFIRMED", "发送前会话已切换，已停止") }
    guard frontmostId() == bundleId, normalize(text(matches[0].0, kAXValueAttribute)) == normalize(expected) else { activate(previous); fail("DESKTOP_TARGET_UNCONFIRMED", "发送前输入目标发生变化，已停止") }
    key(36)
    pause(0.2)
    activate(argument["previous"] as? String ?? previous)
    emit(["ok": true])
case "press":
    // Press the one button whose title is exactly argument.title (a sidebar session row).
    // Claude ignores the press while it is in the background, so bring it forward first.
    let (app, window, previous) = prepareWindow()
    let wanted = argument["title"] as? String ?? ""
    let matches = collect(window).filter { $0.1["role"] as? String == "AXButton" && $0.1["title"] as? String == wanted }
    guard matches.count == 1 else { activate(previous); fail("DESKTOP_TARGET_UNCONFIRMED", "Claude 侧栏中找到 \(matches.count) 个同名会话") }
    let row = matches[0].0
    AXUIElementPerformAction(row, "AXScrollToVisible" as CFString)
    pause(0.25)
    guard let box = frame(row), box.width > 20, box.height > 8 else { activate(previous); fail("DESKTOP_TARGET_UNCONFIRMED", "无法定位 Claude 侧栏中的会话") }
    // Try multiple points on the left-to-middle region of the row (avoiding right-edge hover icons)
    // and auto-raise the window once if a transient popup/overlay covered the first point.
    var targetPoint = safeClickPoint(for: row, app: app, window: window, allowSameAppPortal: false, fractions: [0.35, 0.20, 0.50, 0.12, 0.62])
    if targetPoint == nil {
        key(53); pause(0.12) // Dismiss stray Claude popover if any
        targetPoint = safeClickPoint(for: row, app: app, window: window, allowSameAppPortal: false, fractions: [0.35, 0.20, 0.50, 0.12, 0.62])
    }
    guard let point = targetPoint else { activate(previous); fail("DESKTOP_TARGET_UNCONFIRMED", "Claude 侧栏中的会话被遮挡，已尝试自动处理仍被外部窗口覆盖") }
    click(point)
    emit(["ok": true, "previous": previous])
case "open-route":
    // Open the sidebar row that links to exactly argument.route (Antigravity only).
    let (_, window, _) = prepareWindow()
    let route = argument["route"] as? String ?? ""
    guard bundleId == "com.google.antigravity", route.hasPrefix("/c/") else { fail("DESKTOP_PROTOCOL", "未知会话地址") }
    guard let row = collect(window, roles: ["AXLink"]).first(where: { localPath($0.0) == route })?.0 else {
        fail("DESKTOP_TARGET_UNCONFIRMED", "Claude 侧栏里没有显示这个会话，请先在桌面打开它")
    }
    AXUIElementPerformAction(row, "AXScrollToVisible" as CFString)
    pause(0.25)
    AXUIElementPerformAction(row, kAXPressAction as CFString)
    for _ in 0..<10 { if webAreaPath(window) == route { emit(["ok": true]) }; pause(0.1) }
    guard let box = frame(row), box.width > 20, box.height > 8 else { fail("DESKTOP_TARGET_UNCONFIRMED", "无法定位侧栏中的会话") }
    let point = CGPoint(x: box.minX + min(box.width * 0.35, 90), y: box.midY)
    guard owns(row, point) else { fail("DESKTOP_TARGET_UNCONFIRMED", "侧栏中的会话被遮挡，已停止") }
    click(point)
    emit(["ok": true])
case "paste":
    // Bring Claude forward, focus the only composer and paste argument.text. The
    // previous clipboard is restored; the caller reads the composer back before sending.
    let (app, window) = requireWindow()
    let composers = collect(window).filter { $0.1["role"] as? String == "AXTextArea" }
    guard composers.count == 1 else { fail("DESKTOP_TARGET_UNCONFIRMED", "Claude 窗口中有 \(composers.count) 个输入框，无法确定发送位置") }
    let previous = frontmostId()
    guard waitFrontmost(app) else { activate(previous); fail("DESKTOP_FOCUS", "无法把 Claude 切到前台") }
    AXUIElementSetAttributeValue(composers[0].0, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    pause(0.12)
    if (attr(composers[0].0, kAXFocusedAttribute) as? Bool) != true, let box = frame(composers[0].0), box.width > 10, box.height > 8 {
        let pt = CGPoint(x: box.minX + min(box.width * 0.4, 120), y: box.midY)
        if owns(composers[0].0, pt) { click(pt); pause(0.08) }
    }
    let board = NSPasteboard.general
    let saved = (board.pasteboardItems ?? []).map { item -> NSPasteboardItem in
        let copy = NSPasteboardItem()
        for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
        return copy
    }
    board.clearContents()
    board.setString(argument["text"] as? String ?? "", forType: .string)
    guard frontmostId() == bundleId else { board.clearContents(); board.writeObjects(saved); fail("DESKTOP_FOCUS", "Claude 已不在前台，已停止输入") }
    key(9, command: true) // ⌘V
    pause(0.35)
    board.clearContents()
    if !saved.isEmpty { board.writeObjects(saved) }
    emit(["ok": true, "previous": previous])
case "submit":
    // Press Return in Claude only while it is still frontmost, then hand focus back.
    let (app, _) = requireWindow()
    guard frontmostId() == bundleId else { fail("DESKTOP_FOCUS", "Claude 已不在前台，未发送") }
    key(36)
    pause(0.2)
    activate(argument["previous"] as? String ?? "")
    _ = app
    emit(["ok": true])
case "submit-draft":
    // Focus and submit only the exact observed draft in the expected conversation.
    let (app, window) = requireWindow()
    let expectedTitle = argument["title"] as? String ?? ""
    let expectedHash = argument["hash"] as? String ?? ""
    let previous = argument["previous"] as? String ?? ""
    let items = collect(window)
    let heading = items.first {
        $0.1["role"] as? String == "AXHeading" && $0.1["desc"] as? String == expectedTitle && (($0.1["title"] as? String ?? "").isEmpty || ($0.1["title"] as? String ?? "") == expectedTitle)
    }
    let matchesWebTitle = webAreaTitle(window) == expectedTitle
    let composers = items.filter { $0.1["role"] as? String == "AXTextArea" }
    guard !expectedTitle.isEmpty, !expectedHash.isEmpty,
          (heading?.1["desc"] as? String == expectedTitle || matchesWebTitle), composers.count == 1 else {
        fail("DESKTOP_TARGET_UNCONFIRMED", "Claude 会话或输入框已变化，未发送草稿")
    }
    guard waitFrontmost(app) else { activate(previous); fail("DESKTOP_FOCUS", "无法把 Claude 切到前台") }
    let composer = composers[0].0
    let currentHeading = heading?.0
    AXUIElementSetAttributeValue(composer, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    pause(0.1)
    if (attr(composer, kAXFocusedAttribute) as? Bool) != true, let box = frame(composer), box.width > 10, box.height > 8 {
        let pt = CGPoint(x: box.minX + min(box.width * 0.4, 120), y: box.midY)
        if owns(composer, pt) { click(pt); pause(0.08) }
    }
    let currentVal = text(composer, kAXValueAttribute)
    let currentHash = SHA256.hash(data: Data(currentVal.utf8)).map { String(format: "%02x", $0) }.joined()
    let titleOk = currentHeading.map { text($0, kAXDescriptionAttribute) == expectedTitle } ?? (webAreaTitle(window) == expectedTitle)
    guard frontmostId() == bundleId,
          mainWindow(app).map({ CFEqual($0, window) }) == true,
          titleOk,
          attr(composer, kAXFocusedAttribute) as? Bool == true,
          currentHash == expectedHash else {
        fail("DESKTOP_DRAFT", "Claude 草稿已变化，请先在桌面处理")
    }
    key(36)
    pause(0.25)
    activate(previous)
    emit(["ok": true])
case "clear":
    // Clear only the observed draft in the expected conversation.
    let (app, window) = requireWindow()
    let expectedTitle = argument["title"] as? String ?? ""
    let expectedHash = argument["hash"] as? String ?? ""
    let items = collect(window)
    let heading = items.first {
        $0.1["role"] as? String == "AXHeading" && $0.1["desc"] as? String == expectedTitle && (($0.1["title"] as? String ?? "").isEmpty || ($0.1["title"] as? String ?? "") == expectedTitle)
    }
    let matchesWebTitle = webAreaTitle(window) == expectedTitle
    let composers = items.filter { $0.1["role"] as? String == "AXTextArea" }
    guard !expectedTitle.isEmpty, !expectedHash.isEmpty,
          (heading?.1["desc"] as? String == expectedTitle || matchesWebTitle), composers.count == 1,
          frontmostId() == bundleId else {
        fail("DESKTOP_TARGET_UNCONFIRMED", "Claude 会话或输入框已变化，未清空草稿")
    }
    let composer = composers[0].0
    let currentHeading = heading?.0
    func canClear() -> Bool {
        let value = text(composer, kAXValueAttribute)
        let hash = SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
        let titleOk = currentHeading.map { text($0, kAXDescriptionAttribute) == expectedTitle } ?? (webAreaTitle(window) == expectedTitle)
        return frontmostId() == bundleId
            && mainWindow(app).map { CFEqual($0, window) } == true
            && titleOk
            && attr(composer, kAXFocusedAttribute) as? Bool == true
            && hash == expectedHash
    }
    AXUIElementSetAttributeValue(composer, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    pause(0.08)
    if (attr(composer, kAXFocusedAttribute) as? Bool) != true, let box = frame(composer), box.width > 10, box.height > 8 {
        let pt = CGPoint(x: box.minX + min(box.width * 0.4, 120), y: box.midY)
        if owns(composer, pt) { click(pt); pause(0.08) }
    }
    guard canClear() else { fail("DESKTOP_DRAFT", "Claude 草稿已变化，请先在桌面处理") }
    key(0, command: true) // ⌘A
    pause(0.05)
    guard canClear() else { fail("DESKTOP_DRAFT", "Claude 草稿已变化，请先在桌面处理") }
    key(51) // Delete
    pause(0.1)
    emit(["ok": true])
case "restore":
    // Hand the foreground back after a refused send.
    activate(argument["previous"] as? String ?? "")
    emit(["ok": true])
default:
    fail("DESKTOP_PROTOCOL", "未知命令")
}
