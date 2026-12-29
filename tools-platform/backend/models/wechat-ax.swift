// macOS WeChat (4.x Qt / 3.x Cocoa) native automation helper.
// Compiled on first use by wechat-desktop-sender.js.
// Because WeChat 4.x renders its chat list, header, search popup, and composer
// on a custom Qt canvas with no child AX controls, this helper pairs macOS
// Accessibility input events with ScreenCaptureKit window capture + on-device
// Apple Vision OCR to read headers, search results, and the Send button.
// Every decision (target matching, uniqueness, ambiguity refusal) lives in Node
// so it can be thoroughly unit-tested without touching real WeChat.
// Usage: wechat-ax <command> [json-argument]; prints one JSON object.
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ScreenCaptureKit
import Vision

let wechatBundleId = "com.tencent.xinWeChat"

func emit(_ value: [String: Any]) -> Never {
    let data = (try? JSONSerialization.data(withJSONObject: value)) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data)
    exit(0)
}
func fail(_ code: String, _ message: String) -> Never {
    emit(["ok": false, "code": code, "error": message])
}

func pause(_ seconds: Double) {
    RunLoop.current.run(until: Date().addingTimeInterval(seconds))
}
func frontmostId() -> String {
    pause(0.01)
    return NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""
}
func wechatApp() -> NSRunningApplication? {
    NSRunningApplication.runningApplications(withBundleIdentifier: wechatBundleId).first
}
func activateBundle(_ bundle: String) {
    if bundle.isEmpty || bundle == wechatBundleId { return }
    NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first?.activate()
}
func waitFrontmost(_ app: NSRunningApplication, attempts: Int = 35) -> Bool {
    for i in 0..<attempts {
        if frontmostId() == wechatBundleId { return true }
        if i % 8 == 0 { app.activate() }
        pause(0.08)
    }
    return false
}
func attr(_ element: AXUIElement, _ name: String) -> AnyObject? {
    var value: AnyObject?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func strAttr(_ element: AXUIElement, _ name: String) -> String {
    if let s = attr(element, name) as? String { return s }
    if let n = attr(element, name) as? NSNumber { return n.stringValue }
    return ""
}
func key(_ code: CGKeyCode, command: Bool = false) {
    let source = CGEventSource(stateID: .combinedSessionState)
    for down in [true, false] {
        let ev = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
        if command { ev?.flags = .maskCommand }
        ev?.post(tap: .cghidEventTap)
        usleep(22_000)
    }
}
func clickPoint(_ point: CGPoint, restoreCursor: Bool = true) {
    let saved = CGEvent(source: nil)?.location
    let source = CGEventSource(stateID: .combinedSessionState)
    for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
        CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
        pause(0.04)
    }
    if restoreCursor, let saved = saved {
        CGWarpMouseCursorPosition(saved)
    }
}
func savePasteboard() -> [NSPasteboardItem] {
    (NSPasteboard.general.pasteboardItems ?? []).map { item in
        let copy = NSPasteboardItem()
        for type in item.types {
            if let data = item.data(forType: type) {
                copy.setData(data, forType: type)
            }
        }
        return copy
    }
}
func restorePasteboard(_ items: [NSPasteboardItem]) {
    let board = NSPasteboard.general
    board.clearContents()
    if !items.isEmpty {
        board.writeObjects(items)
    }
}
func normalizeComposer(_ s: String) -> String {
    return s
        .replacingOccurrences(of: "\r\n", with: "\n")
        .replacingOccurrences(of: "\r", with: "\n")
        .trimmingCharacters(in: .whitespacesAndNewlines)
}
func ensureWechatMainWindowVisible(_ app: NSRunningApplication) {
    let root = AXUIElementCreateApplication(app.processIdentifier)
    var axWindows = (attr(root, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    if !axWindows.isEmpty {
        if let first = axWindows.first {
            AXUIElementPerformAction(first, kAXRaiseAction as CFString)
        }
        return
    }
    // WeChat's main window may be closed to the Dock/MenuBar; `open <bundlePath>` restores it.
    if let bundlePath = app.bundleURL?.path {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        task.arguments = [bundlePath]
        try? task.run()
        task.waitUntilExit()
    }
    for _ in 0..<20 {
        pause(0.08)
        axWindows = (attr(root, kAXWindowsAttribute) as? [AXUIElement]) ?? []
        if !axWindows.isEmpty { return }
    }
    // Fallback: press 窗口 -> 聊天 menu item
    if let mb = attr(root, kAXMenuBarAttribute) {
        let menus = (attr(mb as! AXUIElement, kAXChildrenAttribute) as? [AXUIElement]) ?? []
        for item in menus where ["窗口", "Window"].contains(strAttr(item, kAXTitleAttribute)) {
            if let submenus = attr(item, kAXChildrenAttribute) as? [AXUIElement], let menu = submenus.first {
                let items = (attr(menu, kAXChildrenAttribute) as? [AXUIElement]) ?? []
                if let chatItem = items.first(where: { ["聊天", "Chats"].contains(strAttr($0, kAXTitleAttribute)) }) {
                    AXUIElementPerformAction(chatItem, kAXPressAction as CFString)
                    pause(0.25)
                    break
                }
            }
        }
    }
}

struct OcrItem {
    let text: String
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let screenX: Double
    let screenY: Double

    func toDict() -> [String: Any] {
        return [
            "text": text,
            "x": (x * 10).rounded() / 10,
            "y": (y * 10).rounded() / 10,
            "width": (width * 10).rounded() / 10,
            "height": (height * 10).rounded() / 10,
            "screenX": (screenX * 10).rounded() / 10,
            "screenY": (screenY * 10).rounded() / 10
        ]
    }
}

func runOcr(on image: CGImage, originX: Double, originY: Double, pointWidth: Double, pointHeight: Double, offsetX: Double = 0, offsetY: Double = 0) -> [OcrItem] {
    let req = VNRecognizeTextRequest()
    req.recognitionLanguages = ["zh-Hans", "en-US"]
    req.recognitionLevel = .accurate
    req.usesLanguageCorrection = false
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    do {
        try handler.perform([req])
    } catch {
        return []
    }
    var out: [OcrItem] = []
    for obs in req.results ?? [] {
        guard let top = obs.topCandidates(1).first else { continue }
        let s = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { continue }
        let bb = obs.boundingBox
        let relX = offsetX + bb.origin.x * pointWidth
        let relY = offsetY + (1.0 - bb.origin.y - bb.height) * pointHeight
        let w = bb.width * pointWidth
        let h = bb.height * pointHeight
        out.append(OcrItem(
            text: s,
            x: relX,
            y: relY,
            width: w,
            height: h,
            screenX: originX + relX + w / 2.0,
            screenY: originY + relY + h / 2.0
        ))
    }
    return out.sorted { a, b in
        if abs(a.y - b.y) > 8 { return a.y < b.y }
        return a.x < b.x
    }
}

func backingScale(for frame: CGRect) -> Int {
    for screen in NSScreen.screens {
        if screen.frame.intersects(frame) {
            return max(1, Int(screen.backingScaleFactor.rounded()))
        }
    }
    return max(1, Int((NSScreen.main?.backingScaleFactor ?? 2.0).rounded()))
}

func captureWindowImage(_ window: SCWindow, scale: Int) async throws -> CGImage {
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let cfg = SCStreamConfiguration()
    cfg.width = max(1, Int(window.frame.width.rounded()) * scale)
    cfg.height = max(1, Int(window.frame.height.rounded()) * scale)
    cfg.scalesToFit = true
    cfg.showsCursor = false
    return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg)
}

func findWechatWindows(_ pid: pid_t, onScreenOnly: Bool = true) async throws -> [SCWindow] {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: onScreenOnly)
    return content.windows.filter { $0.owningApplication?.processID == pid }
}

func pickMainWindow(from windows: [SCWindow]) -> SCWindow? {
    let large = windows.filter { $0.windowLayer == 0 && $0.frame.width > 500 && $0.frame.height > 360 }
    if let named = large.first(where: { $0.title == "微信" || $0.title == "WeChat" }) { return named }
    return large.max(by: { ($0.frame.width * $0.frame.height) < ($1.frame.width * $1.frame.height) })
}

func inspectMainWindow(_ app: NSRunningApplication) async throws -> [String: Any] {
    let windows = try await findWechatWindows(app.processIdentifier, onScreenOnly: true)
    guard let mainW = pickMainWindow(from: windows) else {
        throw NSError(domain: "WeChatAX", code: 1, userInfo: [NSLocalizedDescriptionKey: "未找到可见的 Mac 微信主窗口"])
    }
    let scale = backingScale(for: mainW.frame)
    let img = try await captureWindowImage(mainW, scale: scale)
    let winW = Double(mainW.frame.width)
    let winH = Double(mainW.frame.height)
    let originX = Double(mainW.frame.origin.x)
    let originY = Double(mainW.frame.origin.y)

    // 1. Top header strip (y: 0..76pt, full width so Node can inspect search bar + active chat header)
    let headerH = min(winH, 76.0)
    let headerRect = CGRect(x: 0, y: 0, width: img.width, height: min(img.height, Int(headerH) * scale))
    var headerItems: [OcrItem] = []
    if let hImg = img.cropping(to: headerRect) {
        headerItems = runOcr(on: hImg, originX: originX, originY: originY, pointWidth: winW, pointHeight: headerH)
    }

    // 2. Bottom-right corner (260x120pt) for Send button (may be faint when empty, bright green once text is pasted)
    let sendBoxW = min(winW, 260.0)
    let sendBoxH = min(winH, 120.0)
    let cropX = max(0, img.width - Int(sendBoxW) * scale)
    let cropY = max(0, img.height - Int(sendBoxH) * scale)
    let cropW = max(1, img.width - cropX)
    let cropH = max(1, img.height - cropY)
    var composerItems: [OcrItem] = []
    if let cImg = img.cropping(to: CGRect(x: cropX, y: cropY, width: cropW, height: cropH)) {
        composerItems = runOcr(
            on: cImg,
            originX: originX,
            originY: originY,
            pointWidth: Double(cropW) / Double(scale),
            pointHeight: Double(cropH) / Double(scale),
            offsetX: Double(cropX) / Double(scale),
            offsetY: Double(cropY) / Double(scale)
        )
    }

    // 3. Only scan center for lock/login screen if header has no chat title on the right side
    let hasRightHeader = headerItems.contains { $0.x >= max(330.0, winW * 0.22) && $0.y <= 52 }
    var locked = false
    if !hasRightHeader {
        let midRect = CGRect(x: img.width / 5, y: img.height / 5, width: img.width * 3 / 5, height: img.height * 3 / 5)
        if let mImg = img.cropping(to: midRect) {
            let centerItems = runOcr(
                on: mImg,
                originX: originX,
                originY: originY,
                pointWidth: winW * 0.6,
                pointHeight: winH * 0.6,
                offsetX: winW * 0.2,
                offsetY: winH * 0.2
            )
            let joined = centerItems.map { $0.text }.joined(separator: " ")
            if joined.contains("已锁定") || joined.contains("解锁") || joined.contains("扫码") || joined.contains("登录微信") || joined.lowercased().contains("locked") {
                locked = true
            }
        }
    }

    return [
        "windowId": Int(mainW.windowID),
        "windowFrame": ["x": originX, "y": originY, "width": winW, "height": winH],
        "headerItems": headerItems.map { $0.toDict() },
        "composerItems": composerItems.map { $0.toDict() },
        "locked": locked
    ]
}

func locateActiveSendButton(_ app: NSRunningApplication) async -> OcrItem? {
    guard let windows = try? await findWechatWindows(app.processIdentifier, onScreenOnly: true),
          let mainW = pickMainWindow(from: windows) else { return nil }
    let scale = backingScale(for: mainW.frame)
    guard let img = try? await captureWindowImage(mainW, scale: scale) else { return nil }
    let winW = Double(mainW.frame.width)
    let winH = Double(mainW.frame.height)
    let boxW = min(winW, 260.0)
    let boxH = min(winH, 120.0)
    let cropX = max(0, img.width - Int(boxW) * scale)
    let cropY = max(0, img.height - Int(boxH) * scale)
    let cropW = max(1, img.width - cropX)
    let cropH = max(1, img.height - cropY)
    guard let cImg = img.cropping(to: CGRect(x: cropX, y: cropY, width: cropW, height: cropH)) else { return nil }
    let items = runOcr(
        on: cImg,
        originX: Double(mainW.frame.origin.x),
        originY: Double(mainW.frame.origin.y),
        pointWidth: Double(cropW) / Double(scale),
        pointHeight: Double(cropH) / Double(scale),
        offsetX: Double(cropX) / Double(scale),
        offsetY: Double(cropY) / Double(scale)
    )
    let matches = items.filter { item in
        let t = item.text.trimmingCharacters(in: .whitespacesAndNewlines)
        return t == "发送" || t == "发送(S)" || t.lowercased() == "send"
    }
    return matches.count == 1 ? matches[0] : nil
}

func runAsync(_ body: @escaping () async -> Void) -> Never {
    let sema = DispatchSemaphore(value: 0)
    Task {
        await body()
        sema.signal()
    }
    sema.wait()
    exit(0)
}

func requirePermissionsAndApp() -> NSRunningApplication {
    guard AXIsProcessTrusted() else {
        fail("AX_PERMISSION", "需要辅助功能权限：请在 macOS“系统设置 → 隐私与安全性 → 辅助功能”中允许运行平台服务的程序")
    }
    guard CGPreflightScreenCaptureAccess() else {
        fail("SCREEN_PERMISSION", "需要录屏权限以校验微信窗口标题：请在 macOS“系统设置 → 隐私与安全性 → 录屏与系统录音”中允许运行平台服务的程序")
    }
    guard let app = wechatApp() else {
        fail("WECHAT_NOT_RUNNING", "Mac 微信未运行，请先打开并登录微信")
    }
    return app
}

let _ = NSApplication.shared
let args = CommandLine.arguments
let command = args.count > 1 ? args[1] : "status"
let argument: [String: Any] = args.count > 2 ? ((try? JSONSerialization.jsonObject(with: Data(args[2].utf8))) as? [String: Any] ?? [:]) : [:]

switch command {
case "status":
    emit([
        "ok": true,
        "trusted": AXIsProcessTrusted(),
        "screenCapture": CGPreflightScreenCaptureAccess(),
        "running": wechatApp() != nil
    ])

case "prepare":
    let app = requirePermissionsAndApp()
    let previous = frontmostId()
    ensureWechatMainWindowVisible(app)
    guard waitFrontmost(app) else {
        activateBundle(previous)
        fail("WECHAT_FOCUS", "无法将 Mac 微信切到前台")
    }
    pause(0.18)
    runAsync {
        var lastError = ""
        for _ in 0..<8 {
            do {
                var info = try await inspectMainWindow(app)
                info["ok"] = true
                info["previous"] = previous
                emit(info)
            } catch {
                lastError = error.localizedDescription
                pause(0.15)
            }
        }
        activateBundle(previous)
        fail("WECHAT_NO_WINDOW", lastError.isEmpty ? "无法定位 Mac 微信主窗口" : lastError)
    }

case "inspect":
    let app = requirePermissionsAndApp()
    runAsync {
        do {
            var info = try await inspectMainWindow(app)
            info["ok"] = true
            emit(info)
        } catch {
            fail("WECHAT_NO_WINDOW", error.localizedDescription)
        }
    }

case "search":
    let app = requirePermissionsAndApp()
    let query = (argument["query"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !query.isEmpty else { fail("WECHAT_INVALID_QUERY", "搜索关键字为空") }
    guard waitFrontmost(app) else { fail("WECHAT_FOCUS", "Mac 微信未在前台") }
    let savedBoard = savePasteboard()
    key(3, command: true) // ⌘F
    pause(0.22)
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(query, forType: .string)
    key(0, command: true) // ⌘A
    pause(0.05)
    key(9, command: true) // ⌘V
    pause(0.15)
    restorePasteboard(savedBoard)

    runAsync {
        var popupWin: SCWindow? = nil
        var mainWin: SCWindow? = nil
        for _ in 0..<10 {
            pause(0.12)
            do {
                let wins = try await findWechatWindows(app.processIdentifier, onScreenOnly: true)
                mainWin = pickMainWindow(from: wins)
                if let mw = mainWin {
                    popupWin = wins.first(where: {
                        $0.windowID != mw.windowID &&
                        $0.frame.width >= 200 &&
                        $0.frame.height >= 60 &&
                        $0.frame.intersects(mw.frame)
                    })
                    if popupWin != nil { break }
                }
            } catch {}
        }
        guard let pop = popupWin else {
            emit(["ok": true, "foundPopup": false, "items": []])
        }
        // Let Qt finish rendering search results inside the popup
        pause(0.22)
        do {
            // Re-fetch popup frame in case its height expanded as results populated
            let wins = try await findWechatWindows(app.processIdentifier, onScreenOnly: true)
            let freshPop = wins.first(where: { $0.windowID == pop.windowID }) ?? pop
            let scale = backingScale(for: freshPop.frame)
            let img = try await captureWindowImage(freshPop, scale: scale)
            let items = runOcr(
                on: img,
                originX: Double(freshPop.frame.origin.x),
                originY: Double(freshPop.frame.origin.y),
                pointWidth: Double(freshPop.frame.width),
                pointHeight: Double(freshPop.frame.height)
            )
            emit([
                "ok": true,
                "foundPopup": true,
                "popupFrame": [
                    "x": Double(freshPop.frame.origin.x),
                    "y": Double(freshPop.frame.origin.y),
                    "width": Double(freshPop.frame.width),
                    "height": Double(freshPop.frame.height)
                ],
                "items": items.map { $0.toDict() }
            ])
        } catch {
            fail("WECHAT_SEARCH_FAILED", "读取微信搜索结果失败：\(error.localizedDescription)")
        }
    }

case "click-result":
    let app = requirePermissionsAndApp()
    guard let screenX = argument["screenX"] as? Double, let screenY = argument["screenY"] as? Double else {
        fail("WECHAT_PROTOCOL", "缺少搜索结果点击坐标")
    }
    guard frontmostId() == wechatBundleId else { fail("WECHAT_FOCUS", "Mac 微信已不在前台，已取消操作") }
    clickPoint(CGPoint(x: screenX, y: screenY))
    pause(0.32)
    runAsync {
        do {
            var info = try await inspectMainWindow(app)
            info["ok"] = true
            emit(info)
        } catch {
            fail("WECHAT_NO_WINDOW", error.localizedDescription)
        }
    }

case "cancel-search":
    if frontmostId() == wechatBundleId {
        key(53); pause(0.08); key(53); pause(0.08)
    }
    emit(["ok": true])

case "paste-and-send":
    let app = requirePermissionsAndApp()
    let message = argument["text"] as? String ?? ""
    guard !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        fail("WECHAT_EMPTY", "消息内容为空")
    }
    guard let composerX = argument["composerX"] as? Double,
          let composerY = argument["composerY"] as? Double else {
        fail("WECHAT_PROTOCOL", "缺少微信输入框坐标")
    }
    let preSendX = argument["sendX"] as? Double
    let preSendY = argument["sendY"] as? Double
    let previous = argument["previous"] as? String ?? ""
    let dryRun = argument["dryRun"] as? Bool ?? false
    guard frontmostId() == wechatBundleId else {
        activateBundle(previous)
        fail("WECHAT_FOCUS", "Mac 微信已不在前台，未发送")
    }

    let board = NSPasteboard.general
    let savedBoard = savePasteboard()
    func cleanupAndFail(_ code: String, _ msg: String) -> Never {
        restorePasteboard(savedBoard)
        activateBundle(previous)
        fail(code, msg)
    }

    // 1. Focus composer & check for existing unsent draft
    clickPoint(CGPoint(x: composerX, y: composerY))
    pause(0.12)
    guard frontmostId() == wechatBundleId else { cleanupAndFail("WECHAT_FOCUS", "聚焦微信输入框时失去前台，未发送") }
    board.clearContents()
    let beforeDraftCopy = board.changeCount
    key(0, command: true) // ⌘A
    pause(0.05)
    key(8, command: true) // ⌘C
    pause(0.09)
    if board.changeCount != beforeDraftCopy {
        let draftStr = (board.string(forType: .string) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let hasItems = !(board.pasteboardItems ?? []).isEmpty
        if !draftStr.isEmpty || hasItems {
            // Deselect so we leave user's draft untouched
            key(124)
            cleanupAndFail("WECHAT_DRAFT", "Mac 微信当前会话输入框已有未发送的草稿，请先在微信中处理，避免覆盖")
        }
    }

    // 2. Paste target text (this also lights up WeChat 4.x's green 发送 button!)
    guard frontmostId() == wechatBundleId else { cleanupAndFail("WECHAT_FOCUS", "粘贴前 Mac 微信失去前台，未发送") }
    board.clearContents()
    board.setString(message, forType: .string)
    key(9, command: true) // ⌘V
    pause(0.24)

    // 3. Read back composer text to verify exact paste
    board.clearContents()
    let beforeReadback = board.changeCount
    key(0, command: true) // ⌘A
    pause(0.05)
    key(8, command: true) // ⌘C
    pause(0.10)
    let readback = board.changeCount != beforeReadback ? (board.string(forType: .string) ?? "") : ""
    if normalizeComposer(readback) != normalizeComposer(message) {
        if !readback.isEmpty && normalizeComposer(message).hasPrefix(normalizeComposer(readback)) {
            key(51) // Delete partial paste we created
            pause(0.06)
        }
        cleanupAndFail("WECHAT_REJECTED", "写入微信输入框的内容与待发送文本不一致，已中止发送")
    }

    // 4. Locate the now-active green 发送 button via quick corner OCR (or use pre-detected coordinates)
    runAsync {
        var targetSendX = preSendX
        var targetSendY = preSendY
        if targetSendX == nil || targetSendY == nil {
            if let btn = await locateActiveSendButton(app) {
                targetSendX = btn.screenX
                targetSendY = btn.screenY
            }
        }
        if dryRun {
            key(51) // Clear our dry-run text
            pause(0.08)
            restorePasteboard(savedBoard)
            activateBundle(previous)
            emit([
                "ok": true,
                "dryRun": true,
                "readbackMatched": true,
                "sendButtonFound": targetSendX != nil && targetSendY != nil,
                "sendX": targetSendX ?? 0,
                "sendY": targetSendY ?? 0
            ])
        }
        guard let finalSendX = targetSendX, let finalSendY = targetSendY else {
            key(51) // Clear unsubmitted text so we don't leave junk in composer
            pause(0.06)
            cleanupAndFail("WECHAT_UI_NOT_READY", "已验证输入框内容，但未能定位微信「发送」按钮，已清空并中止发送")
        }

        // 5. Deselect text, restore user clipboard, and click the green 发送 button
        key(124) // Right arrow to collapse selection
        pause(0.04)
        restorePasteboard(savedBoard)
        guard frontmostId() == wechatBundleId else {
            activateBundle(previous)
            fail("WECHAT_FOCUS", "点击发送前 Mac 微信失去前台，消息留在输入框中，请检查微信")
        }
        clickPoint(CGPoint(x: finalSendX, y: finalSendY))
        pause(0.28)

        // 6. Quick check whether WeChat cleared the composer (keeping user's clipboard intact)
        let postSaved = savePasteboard()
        board.clearContents()
        let beforePostCheck = board.changeCount
        clickPoint(CGPoint(x: composerX, y: composerY))
        pause(0.06)
        key(0, command: true)
        pause(0.04)
        key(8, command: true)
        pause(0.08)
        let remaining = board.changeCount != beforePostCheck ? (board.string(forType: .string) ?? "").trimmingCharacters(in: .whitespacesAndNewlines) : ""
        restorePasteboard(postSaved)

        activateBundle(previous)
        emit(["ok": true, "composerCleared": remaining.isEmpty])
    }

case "restore":
    let previous = argument["previous"] as? String ?? ""
    if argument["cancelSearch"] as? Bool == true && frontmostId() == wechatBundleId {
        key(53); pause(0.08); key(53); pause(0.08)
    }
    activateBundle(previous)
    emit(["ok": true])

default:
    fail("WECHAT_PROTOCOL", "未知命令")
}
