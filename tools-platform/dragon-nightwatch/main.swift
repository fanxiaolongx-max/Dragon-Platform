// 小龙守夜 —— 闲置时在所有显示器上渐暗护屏的 macOS 小程序。说明见 README.md。
import AppKit
import IOKit.pwr_mgt

// MARK: - 判定逻辑（纯函数，--self-test 覆盖）

enum Phase: Int { case off = 0, patrol, deep }

func desiredPhase(idle: Double, patrolAfter: Double, deepExtra: Double, blocked: Bool) -> Phase {
    if blocked || idle < patrolAfter { return .off }
    return idle < patrolAfter + deepExtra ? .patrol : .deep
}

struct DisplayAssertion { let process: String; let type: String }

/// 视频、会议会声明“别关显示器”；常驻声明的开发工具由 ignored 排除，否则永远不会触发。
func blockingProcess(_ list: [DisplayAssertion], ignored: [String]) -> String? {
    let types: Set<String> = ["PreventUserIdleDisplaySleep", "NoDisplaySleepAssertion"]
    return list.first { a in
        types.contains(a.type) && !ignored.contains { $0.caseInsensitiveCompare(a.process) == .orderedSame }
    }?.process
}

func selfTest() {
    func expect(_ ok: Bool, _ name: String) { print(ok ? "ok   " : "FAIL ", name); if !ok { exit(1) } }
    func p(_ idle: Double, _ blocked: Bool = false) -> Phase {
        desiredPhase(idle: idle, patrolAfter: 300, deepExtra: 600, blocked: blocked)
    }
    expect(p(299) == .off, "闲置不足不触发")
    expect(p(300) == .patrol, "5 分钟开始巡逻")
    expect(p(899) == .patrol && p(900) == .deep, "15 分钟熄灯")
    expect(p(5000, true) == .off, "被阻止时不触发")
    let ide = DisplayAssertion(process: "Antigravity", type: "NoDisplaySleepAssertion")
    let video = DisplayAssertion(process: "Google Chrome", type: "PreventUserIdleDisplaySleep")
    let audio = DisplayAssertion(process: "Music", type: "PreventUserIdleSystemSleep")
    expect(blockingProcess([ide, audio], ignored: ["antigravity"]) == nil, "忽略常驻工具和纯音频")
    expect(blockingProcess([ide, video], ignored: ["antigravity"]) == "Google Chrome", "播放视频时让开")
}

// MARK: - 系统状态

func idleSeconds() -> Double {
    // 真实键鼠与程序模拟输入（远程控制、AI 操作）都算活动。
    let any = CGEventType(rawValue: ~0)!
    return min(CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: any),
               CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: any))
}

func displayAssertions() -> [DisplayAssertion] {
    var raw: Unmanaged<CFDictionary>?
    guard IOPMCopyAssertionsByProcess(&raw) == kIOReturnSuccess,
          let dict = raw?.takeRetainedValue() as? [NSNumber: [[String: Any]]] else { return [] }
    return dict.values.flatMap { $0 }.compactMap { a in
        guard let type = a["AssertType"] as? String, (a["AssertLevel"] as? Int ?? 255) > 0 else { return nil }
        return DisplayAssertion(process: a["Process Name"] as? String ?? "?", type: type)
    }
}

/// MateScreen 等投屏软件创建的虚拟显示器。系统没有公开接口；取不到信息时按虚拟屏处理，保证画面可见。
func isVirtualDisplay(_ screen: NSScreen) -> Bool {
    typealias InfoFunction = @convention(c) (CGDirectDisplayID) -> Unmanaged<CFDictionary>?
    guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber,
          let library = dlopen("/System/Library/Frameworks/CoreDisplay.framework/CoreDisplay", RTLD_LAZY),
          let symbol = dlsym(library, "CoreDisplay_DisplayCreateInfoDictionary"),
          let info = unsafeBitCast(symbol, to: InfoFunction.self)(id.uint32Value)?.takeRetainedValue() as? [String: Any],
          let flag = info["kCGDisplayIsVirtualDevice"] as? NSNumber else { return true }
    return flag.boolValue
}

let defaults = UserDefaults(suiteName: "com.toolsplatform.nightwatch")!
defaults.register(defaults: [
    "enabled": true, "patrolMinutes": 5.0, "deepExtraMinutes": 10.0,
    "ignoredApps": ["powerd", "caffeinate", "Antigravity", "Claude", "ChatGPT", "Codex", "Cursor", "Code", "Electron"]
])

func log(_ s: String) { print("[nightwatch] \(s)"); fflush(stdout) }

// MARK: - 素材

struct Sprites {
    let walk, states, idle: [CGImage]
    init(directory: URL) {
        func atlas(_ name: String) -> [CGImage] {
            let url = directory.appendingPathComponent("\(name)-atlas.png")
            guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
                log("缺少素材：\(url.path)"); exit(1)
            }
            let w = img.width / 4, h = img.height / 2
            return (0..<8).map { img.cropping(to: CGRect(x: $0 % 4 * w, y: $0 / 4 * h, width: w, height: h))! }
        }
        walk = atlas("walk"); states = atlas("states"); idle = atlas("idle")
    }
}

// MARK: - 每块屏幕的画面

final class ScreenStage {
    struct Firefly { let layer: CALayer; let ax, ay, sx, sy, phase: Double }

    let frame: CGRect
    let window: NSPanel
    let root = CALayer(), shade = CALayer(), actor = CALayer()
    let dragon = CALayer(), glow = CAGradientLayer(), clock = CATextLayer(), zzz = CATextLayer()
    var fireflies: [Firefly] = []
    static let size = CGSize(width: 126, height: 168)

    init(screen: NSScreen) {
        frame = screen.frame
        window = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        window.level = .screenSaver
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = false
        window.hidesOnDeactivate = false
        window.isReleasedWhenClosed = false
        window.ignoresMouseEvents = true   // 从不拦截点击
        // 实体屏不出现在截图和远程画面里；虚拟屏靠抓屏投送画面，必须允许抓取，否则对面看不到。
        window.sharingType = isVirtualDisplay(screen) ? .readOnly : .none
        let view = NSView(frame: CGRect(origin: .zero, size: frame.size))
        view.layer = root
        view.wantsLayer = true
        window.contentView = view
        window.setFrame(frame, display: false)

        root.frame = view.bounds
        shade.frame = view.bounds
        shade.backgroundColor = .black
        shade.opacity = 0
        root.addSublayer(shade)

        for _ in 0..<7 {
            let l = CAGradientLayer()
            l.type = .radial
            l.colors = [CGColor(red: 1, green: 0.95, blue: 0.55, alpha: 1), CGColor(red: 0.8, green: 0.9, blue: 0.3, alpha: 0.35),
                        CGColor(red: 0.6, green: 0.8, blue: 0.2, alpha: 0)]
            l.locations = [0, 0.25, 1]
            l.startPoint = CGPoint(x: 0.5, y: 0.5); l.endPoint = CGPoint(x: 1, y: 1)
            l.bounds = CGRect(x: 0, y: 0, width: 16, height: 16)
            root.addSublayer(l)
            fireflies.append(Firefly(layer: l, ax: .random(in: 0.2...0.5), ay: .random(in: 0.2...0.5),
                                     sx: .random(in: 0.02...0.06), sy: .random(in: 0.02...0.06), phase: .random(in: 0...100)))
        }

        let scale = screen.backingScaleFactor
        for (t, size) in [(clock, 54.0), (zzz, 22.0)] {
            t.font = NSFont.systemFont(ofSize: size, weight: .thin)
            t.fontSize = size
            t.contentsScale = scale
            t.alignmentMode = .center
            t.opacity = 0
        }
        clock.foregroundColor = CGColor(red: 0.75, green: 0.68, blue: 0.5, alpha: 1)
        clock.bounds = CGRect(x: 0, y: 0, width: 220, height: 68)
        root.addSublayer(clock)

        let s = Self.size
        actor.bounds = CGRect(origin: .zero, size: s)
        glow.type = .radial
        glow.colors = [CGColor(red: 1, green: 0.72, blue: 0.3, alpha: 0.42), CGColor(red: 1, green: 0.6, blue: 0.2, alpha: 0.1),
                       CGColor(red: 1, green: 0.5, blue: 0.1, alpha: 0)]
        glow.locations = [0, 0.4, 1]
        glow.startPoint = CGPoint(x: 0.5, y: 0.5); glow.endPoint = CGPoint(x: 1, y: 1)
        glow.bounds = CGRect(x: 0, y: 0, width: 260, height: 260)
        glow.position = CGPoint(x: 142, y: 52)
        let lantern = CALayer()
        lantern.contents = Self.lanternImage
        lantern.contentsScale = 2
        lantern.frame = CGRect(x: 60, y: 28, width: 100, height: 80)
        dragon.frame = actor.bounds
        dragon.contentsGravity = .resizeAspect
        dragon.minificationFilter = .trilinear
        actor.addSublayer(glow); actor.addSublayer(lantern); actor.addSublayer(dragon)
        root.addSublayer(actor)

        zzz.string = "z Z z"
        zzz.foregroundColor = CGColor(red: 0.6, green: 0.85, blue: 0.82, alpha: 1)
        zzz.bounds = CGRect(x: 0, y: 0, width: 80, height: 30)
        root.addSublayer(zzz)
    }

    /// 竹竿挑着的小灯笼，竿尾藏在小龙身后。
    static let lanternImage: CGImage = {
        let c = CGContext(data: nil, width: 200, height: 160, bitsPerComponent: 8, bytesPerRow: 0,
                          space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        c.scaleBy(x: 2, y: 2)
        c.setLineCap(.round)
        c.setStrokeColor(CGColor(red: 0.5, green: 0.36, blue: 0.2, alpha: 1)); c.setLineWidth(3)
        c.move(to: CGPoint(x: 5, y: 38)); c.addLine(to: CGPoint(x: 82, y: 72)); c.strokePath()
        c.setLineWidth(1)
        c.move(to: CGPoint(x: 82, y: 72)); c.addLine(to: CGPoint(x: 82, y: 42)); c.strokePath()
        c.setFillColor(CGColor(red: 0.98, green: 0.62, blue: 0.24, alpha: 1))
        c.fillEllipse(in: CGRect(x: 68, y: 10, width: 28, height: 30))
        c.setFillColor(CGColor(red: 1, green: 0.88, blue: 0.55, alpha: 1))
        c.fillEllipse(in: CGRect(x: 75, y: 15, width: 14, height: 20))
        c.setFillColor(CGColor(red: 0.45, green: 0.2, blue: 0.12, alpha: 1))
        c.fill(CGRect(x: 75, y: 38, width: 14, height: 4)); c.fill(CGRect(x: 75, y: 8, width: 14, height: 4))
        return c.makeImage()!
    }()
}

// MARK: - 小龙与场景

final class Scene {
    enum Act { case yawn, walk, doze, startled }
    let sprites: Sprites
    var stages: [ScreenStage] = []
    var act = Act.yawn, actTime = 0.0, actLength = 3.0
    var pos = CGPoint.zero, target = CGPoint.zero, facing = 1.0
    var time = 0.0, dim = 0.0, clockAlpha = 0.0
    let formatter: DateFormatter = { let f = DateFormatter(); f.dateFormat = "HH:mm"; return f }()

    init(sprites: Sprites) { self.sprites = sprites }

    func open(on screens: [NSScreen]) {
        stages.forEach { $0.window.close() }
        stages = screens.map(ScreenStage.init)
        pos = randomPoint(); pickTarget()
        begin(.yawn, 3)
        dim = 0; clockAlpha = 0
    }

    func close() { stages.forEach { $0.window.close() }; stages = [] }
    func begin(_ a: Act, _ length: Double) { act = a; actTime = 0; actLength = length }

    func randomPoint(avoiding current: CGPoint? = nil) -> CGPoint {
        // 多数时候换一块屏幕，保证每块屏都有机会被照顾到。
        let others = stages.filter { s in current.map { !s.frame.contains($0) } ?? true }
        let f = ((Double.random(in: 0...1) < 0.7 ? others : stages).randomElement() ?? stages[0]).frame
        return CGPoint(x: .random(in: f.minX + 120...f.maxX - 120), y: .random(in: f.minY + 110...f.maxY - 130))
    }
    func pickTarget() { target = randomPoint(avoiding: pos) }

    func step(_ dt: Double, phase: Phase) {
        time += dt; actTime += dt
        let goal = phase == .deep ? 1.0 : phase == .patrol ? 0.72 : 0
        dim += max(-dt / 0.45, min(dt / 5, goal - dim))
        clockAlpha += max(-dt / 0.4, min(dt / 6, (phase == .deep ? 0.4 : 0) - clockAlpha))

        var frame: CGImage
        switch act {
        case .yawn:
            frame = sprites.idle[[0, 1, 2, 2, 3, 1, 2, 0][min(7, Int(actTime / actLength * 8))]]
            if actTime > actLength { begin(.walk, 0) }
        case .walk:
            let dx = target.x - pos.x, dy = target.y - pos.y, d = hypot(dx, dy)
            let move = min(d, (phase == .deep ? 38 : 62) * dt)
            if d > 1 { pos.x += dx / d * move; pos.y += dy / d * move }
            if abs(dx) > 2 { facing = dx > 0 ? 1 : -1 }
            frame = sprites.walk[Int(actTime * 6) % 8]
            if d < 3 {
                if Double.random(in: 0...1) < 0.5 { begin(.doze, .random(in: 14...28)) }
                pickTarget()
            }
        case .doze:
            frame = sprites.states[actTime < 1.5 ? 4 : actTime < 3.5 || actTime > actLength - 1 ? 5 : 6]
            pos.y += sin(time * 0.5) * 3 * dt   // 睡着也轻轻漂浮，画面不静止
            pos.x += facing * 2 * dt
            if actTime > actLength { begin(.walk, 0) }
        case .startled:
            frame = sprites.states[Int(actTime * 14) % 2 + 2]
            pos.y += 420 * dt
        }
        render(frame, bright: phase == .deep ? 0.6 : 0.95)
    }

    private func render(_ frame: CGImage, bright: Double) {
        CATransaction.begin(); CATransaction.setDisableActions(true)
        let fade = act == .startled ? max(0, 1 - actTime / 0.45) : min(1, dim / 0.3)
        let bob = act == .walk ? abs(sin(actTime * 4.7)) * 4 : sin(time * 1.5) * 2
        let now = formatter.string(from: Date())
        let asleep = act == .doze && actTime > 3.5 && actTime < actLength - 1
        for (i, s) in stages.enumerated() {
            s.shade.opacity = Float(dim)
            let local = CGPoint(x: pos.x - s.frame.minX, y: pos.y - s.frame.minY + bob)
            let visible = s.root.bounds.insetBy(dx: -220, dy: -220).contains(local)
            s.actor.isHidden = !visible
            s.zzz.isHidden = !visible
            if visible {
                s.dragon.contents = frame
                s.actor.position = local
                s.actor.transform = CATransform3DMakeScale(facing, 1, 1)
                s.actor.opacity = Float(fade * bright)
                s.glow.opacity = Float(0.85 + 0.15 * sin(time * 5.3) * sin(time * 2.1))
                let z = (time * 0.4).truncatingRemainder(dividingBy: 1)
                s.zzz.position = CGPoint(x: local.x + facing * 45, y: local.y + 80 + z * 26)
                s.zzz.opacity = asleep ? Float((1 - z) * 0.7 * fade) : 0
            }
            let size = s.root.bounds.size
            for f in s.fireflies {
                f.layer.position = CGPoint(x: size.width * (0.5 + f.ax * sin(time * f.sx + f.phase)),
                                           y: size.height * (0.5 + f.ay * cos(time * f.sy + f.phase * 1.7)))
                f.layer.opacity = Float(pow(max(0, sin(time * 0.7 + f.phase)), 2) * 0.75 * fade)
            }
            if s.clock.string as? String != now { s.clock.string = now }
            let t = time * 0.02 + Double(i) * 2.1
            s.clock.position = CGPoint(x: size.width * (0.5 + 0.36 * sin(t)), y: size.height * (0.5 + 0.36 * sin(t * 1.37 + 1)))
            s.clock.opacity = Float(clockAlpha)
        }
        CATransaction.commit()
    }
}

// MARK: - 控制器

final class Nightwatch: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let scene: Scene
    let fast: Bool   // --demo：几秒内走完整个流程
    var phase = Phase.off
    var manualStart: Date?, pausedUntil: Date?
    var poll: Timer?, animation: Timer?, activity: NSObjectProtocol?
    var lastTick = Date(), lastCheck = Date.distantPast, closing = false
    let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)

    init(sprites: Sprites, fast: Bool) { scene = Scene(sprites: sprites); self.fast = fast }

    var patrolAfter: Double { fast ? 3 : max(30, defaults.double(forKey: "patrolMinutes") * 60) }
    var deepExtra: Double { fast ? 9 : max(30, defaults.double(forKey: "deepExtraMinutes") * 60) }
    var enabled: Bool { defaults.bool(forKey: "enabled") }
    var paused: Bool { pausedUntil.map { $0 > Date() } ?? false }
    var blocker: String? { blockingProcess(displayAssertions(), ignored: defaults.stringArray(forKey: "ignoredApps") ?? []) }

    func applicationDidFinishLaunching(_ n: Notification) {
        status.button?.title = "🐲"
        let menu = NSMenu(); menu.delegate = self; status.menu = menu
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self, self.phase != .off else { return }
            self.finish(); log("显示器变化，重新布置")
        }
        poll = Timer.scheduledTimer(withTimeInterval: fast ? 0.5 : 2, repeats: true) { [weak self] _ in
            guard let self, self.animation == nil else { return }
            self.evaluate()
        }
        poll?.tolerance = 0.5
        log("已启动：\(NSScreen.screens.count) 块屏幕，闲置 \(Int(patrolAfter)) 秒开始守夜")
    }

    func evaluate() {
        let idle = idleSeconds()
        var next: Phase
        if let start = manualStart {
            // 点菜单本身也是输入，给 2 秒把手拿开。
            let elapsed = Date().timeIntervalSince(start)
            if elapsed - idle > 2 { manualStart = nil; next = .off }
            else { next = desiredPhase(idle: patrolAfter + elapsed, patrolAfter: patrolAfter, deepExtra: deepExtra, blocked: false) }
        } else {
            next = enabled && !paused ? desiredPhase(idle: idle, patrolAfter: patrolAfter, deepExtra: deepExtra, blocked: false) : .off
            if next != .off, blocker != nil { next = .off }
        }
        guard next != phase else { return }
        log("\(phase) → \(next)（闲置 \(Int(idle)) 秒）")
        let previous = phase
        phase = next
        if next == .off { closing = true; scene.begin(.startled, 0.5) }
        else if previous == .off { start() }
        else { startAnimation() }
    }

    func start() {
        closing = false
        scene.open(on: NSScreen.screens)
        scene.step(0, phase: phase)
        scene.stages.forEach { $0.window.orderFrontRegardless() }
        activity = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "nightwatch")
        startAnimation()
    }

    func startAnimation() {
        animation?.invalidate()
        lastTick = Date()
        let t = Timer(timeInterval: phase == .deep ? 1 / 15 : 1 / 30, repeats: true) { [weak self] _ in self?.tick() }
        RunLoop.main.add(t, forMode: .common)
        animation = t
    }

    func tick() {
        let now = Date()
        scene.step(min(0.1, now.timeIntervalSince(lastTick)), phase: phase)
        lastTick = now
        if closing { if scene.dim <= 0.01, scene.actTime > 0.45 { finish() }; return }
        if now.timeIntervalSince(lastCheck) > 0.2 { lastCheck = now; evaluate() }
    }

    func finish() {
        animation?.invalidate(); animation = nil
        scene.close()
        phase = .off; closing = false; manualStart = nil
        if let a = activity { ProcessInfo.processInfo.endActivity(a); activity = nil }
    }

    // MARK: 菜单

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        func add(_ title: String, _ action: Selector?, to m: NSMenu, on: Bool = false, value: Any? = nil) {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: "")
            i.target = self; i.state = on ? .on : .off; i.representedObject = value
            m.addItem(i)
        }
        let state = !enabled ? "守夜已关闭"
            : paused ? "暂停中，\(scene.formatter.string(from: pausedUntil!)) 恢复"
            : blocker.map { "\($0) 正在使用屏幕，先不打扰" } ?? "闲置 \(Int(patrolAfter / 60)) 分钟后小龙出来守夜"
        add(state, nil, to: menu)
        menu.addItem(.separator())
        add("现在就守夜", #selector(startNow), to: menu)
        add(paused ? "结束暂停" : "暂停 1 小时", #selector(togglePause), to: menu)
        add("自动守夜", #selector(toggleEnabled), to: menu, on: enabled)
        menu.addItem(.separator())
        for (title, key, options) in [("闲置多久出来", "patrolMinutes", [1.0, 3, 5, 10, 15, 30]),
                                      ("再过多久全黑", "deepExtraMinutes", [1.0, 5, 10, 20, 30])] {
            let sub = NSMenu()
            for m in options { add("\(Int(m)) 分钟", #selector(setMinutes(_:)), to: sub, on: defaults.double(forKey: key) == m, value: [key, m] as [Any]) }
            let i = NSMenuItem(title: title, action: nil, keyEquivalent: ""); i.submenu = sub
            menu.addItem(i)
        }
    }
    @objc func startNow() { manualStart = Date(); evaluate() }
    @objc func togglePause() { pausedUntil = paused ? nil : Date().addingTimeInterval(3600) }
    @objc func toggleEnabled() { defaults.set(!enabled, forKey: "enabled") }
    @objc func setMinutes(_ i: NSMenuItem) {
        guard let v = i.representedObject as? [Any], let key = v[0] as? String else { return }
        defaults.set(v[1], forKey: key)
    }
}

// MARK: - 入口

setvbuf(stdout, nil, _IOLBF, 0)
let args = CommandLine.arguments
if args.contains("--self-test") { selfTest(); exit(0) }
if args.contains("--status") {
    print("闲置 \(Int(idleSeconds())) 秒")
    NSScreen.screens.forEach { print($0.localizedName, isVirtualDisplay($0) ? "虚拟屏" : "实体屏") }
    displayAssertions().forEach { print($0.process, $0.type) }
    print("阻止者：", blockingProcess(displayAssertions(), ignored: defaults.stringArray(forKey: "ignoredApps") ?? []) ?? "无")
    exit(0)
}
let assets = ProcessInfo.processInfo.environment["NIGHTWATCH_ASSETS"].map { URL(fileURLWithPath: $0) }
    ?? URL(fileURLWithPath: args[0]).resolvingSymlinksInPath().deletingLastPathComponent()
        .appendingPathComponent("../../desktop-pet/assets/dragon").standardized
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let sprites = Sprites(directory: assets)

if let i = args.firstIndex(of: "--snapshot"), args.count > i + 1 {
    // 离屏渲染，不打扰正在使用的屏幕。
    let scene = Scene(sprites: sprites)
    scene.open(on: NSScreen.screens)
    func save(_ name: String) {
        for (n, s) in scene.stages.enumerated() {
            let c = CGContext(data: nil, width: Int(s.frame.width), height: Int(s.frame.height), bitsPerComponent: 8, bytesPerRow: 0,
                              space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            c.setFillColor(CGColor(red: 0.9, green: 0.92, blue: 0.95, alpha: 1)); c.fill(s.root.bounds)
            s.root.render(in: c)
            let rep = NSBitmapImageRep(cgImage: c.makeImage()!)
            try? rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[i + 1]).appendingPathComponent("\(name)-\(n).png"))
        }
    }
    let f = scene.stages[0].frame
    scene.pos = CGPoint(x: f.midX, y: f.midY); scene.target = CGPoint(x: f.maxX - 200, y: f.midY)
    for _ in 0..<300 { scene.step(1 / 30, phase: .patrol) }
    save("patrol")
    scene.begin(.doze, 60); scene.facing = -1
    for _ in 0..<300 { scene.step(1 / 30, phase: .deep) }
    save("deep")
    exit(0)
}
let controller = Nightwatch(sprites: sprites, fast: args.contains("--demo"))
app.delegate = controller
app.run()
