// Shrugbit for Mac: a menu-bar app that runs the vault on this computer and opens it in the browser.
//
// It bundles its own Node.js and the compiled Shrugbit (Contents/Resources/node and Contents/Resources/app), so nothing has
// to be installed. Opening the app starts the Personal workspace (or opens it if it is already running) and opens the
// browser. The menu lists every workspace (~/.shrugbit-workspaces.json); choosing one starts it on its own port, in its own
// process. Quitting stops every server this app started, so no Shrugbit keeps running after the app is gone.
//
// Settings for testing (all optional): SHRUGBIT_APP_PORT (the Personal workspace's port), SHRUGBIT_APP_NO_BROWSER=1, and the
// usual SHRUGBIT_HOME and SHRUGBIT_WORKSPACES_FILE.

import AppKit
import Foundation

struct Workspace: Decodable { let id: String; let name: String; let color: String; let root: String; let port: Int }
struct Registry: Decodable { let v: Int; let workspaces: [Workspace] }

final class Server {
    let name: String
    let port: Int
    let process: Process
    init(name: String, port: Int, process: Process) { self.name = name; self.port = port; self.process = process }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private var servers: [String: Server] = [:]
    private let env = ProcessInfo.processInfo.environment
    private var resources: URL { Bundle.main.resourceURL! }
    private var nodeURL: URL { resources.appendingPathComponent("node") }
    private var entryURL: URL { resources.appendingPathComponent("app/dist/index.js") }
    private var logDir: URL { FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Shrugbit") }
    private var personalPort: Int { Int(env["SHRUGBIT_APP_PORT"] ?? "") ?? 3456 }

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let b = statusItem.button {
            b.image = Self.menuIcon()
            b.image?.isTemplate = true
            b.toolTip = "Shrugbit"
        }
        rebuildMenu()
        // A quit from outside (logging out, `kill`) goes through the same clean shutdown as the Quit item.
        signal(SIGTERM, SIG_IGN)
        let src = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        src.setEventHandler { NSApp.terminate(nil) }
        src.resume()
        termSource = src
        // The vault closes when the screen locks or the Mac sleeps (the person can turn this off on the Vault page; the server decides).
        DistributedNotificationCenter.default().addObserver(self, selector: #selector(closeVaults), name: Notification.Name("com.apple.screenIsLocked"), object: nil)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(closeVaults), name: NSWorkspace.willSleepNotification, object: nil)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(closeVaults), name: NSWorkspace.sessionDidResignActiveNotification, object: nil)
        open(workspace: nil)
    }
    private var termSource: DispatchSourceSignal?
    private var quitting = false
    private var restarts: [String: [Date]] = [:]
    /// The demo run from the menu (`shrugbit demo`): kept apart from `servers`, so a lock or a restart of the vaults never touches it.
    private var demo: Process?

    @objc private func closeVaults() { for s in servers.values where s.process.isRunning { kill(s.process.processIdentifier, SIGUSR2) } }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        for s in servers.values where s.process.isRunning { s.process.terminate() }
        if let d = demo, d.isRunning { d.terminate() }
        let deadline = Date().addingTimeInterval(5)
        while (servers.values.contains(where: { $0.process.isRunning }) || (demo?.isRunning ?? false)) && Date() < deadline { usleep(100_000) }
        for s in servers.values where s.process.isRunning { kill(s.process.processIdentifier, SIGKILL) }
        if let d = demo, d.isRunning { kill(d.processIdentifier, SIGKILL) }
    }

    // MARK: workspaces

    private func registry() -> [Workspace] {
        let path = env["SHRUGBIT_WORKSPACES_FILE"] ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".shrugbit-workspaces.json").path
        guard let data = FileManager.default.contents(atPath: path), let r = try? JSONDecoder().decode(Registry.self, from: data) else { return [] }
        return r.workspaces
    }

    private let menu = NSMenu()

    /// The menu is refilled in place just before it opens (menuNeedsUpdate), and after a server starts or stops.
    private func rebuildMenu() {
        menu.delegate = self
        statusItem.menu = menu
        fill(menu)
    }

    private func fill(_ menu: NSMenu) {
        menu.removeAllItems()
        menu.addItem(withTitle: "Open Shrugbit", action: #selector(openPersonal), keyEquivalent: "o").target = self
        let running = servers.values.filter { $0.process.isRunning }.map { "\($0.name) on port \($0.port)" }
        let status = NSMenuItem(title: running.isEmpty ? "Not running" : "Running: " + running.joined(separator: ", "), action: nil, keyEquivalent: "")
        status.isEnabled = false
        menu.addItem(status)
        menu.addItem(.separator())
        let wsMenu = NSMenu()
        let personal = NSMenuItem(title: "Personal", action: #selector(openPersonal), keyEquivalent: "")
        personal.target = self
        wsMenu.addItem(personal)
        for w in registry() {
            let item = NSMenuItem(title: w.name, action: #selector(openWorkspaceItem(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = w.name
            item.image = Self.dot(hex: w.color)
            wsMenu.addItem(item)
        }
        wsMenu.addItem(.separator())
        wsMenu.addItem(withTitle: "New workspace...", action: #selector(newWorkspace), keyEquivalent: "").target = self
        let wsItem = NSMenuItem(title: "Workspaces", action: nil, keyEquivalent: "")
        wsItem.submenu = wsMenu
        menu.addItem(wsItem)
        menu.addItem(withTitle: "Check this Mac...", action: #selector(runDoctor), keyEquivalent: "").target = self
        menu.addItem(withTitle: (demo?.isRunning ?? false) ? "Stop the demo" : "Try the demo", action: #selector(toggleDemo), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Show logs", action: #selector(showLogs), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Shrugbit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    }

    @objc private func openPersonal() { open(workspace: nil) }
    @objc private func openWorkspaceItem(_ sender: NSMenuItem) { open(workspace: sender.representedObject as? String) }

    /// Open a workspace in the browser, starting its server first if it is not running.
    private func open(workspace: String?) {
        let key = workspace ?? "Personal"
        let port = workspace.flatMap { name in registry().first { $0.name == name }?.port } ?? personalPort
        if let s = servers[key], s.process.isRunning { browse(port, workspace: workspace); return }
        // Already running (started by the launcher or another copy)? Then just open it.
        if Self.answersAsShrugbit(port: port) { browse(port, workspace: workspace); return }
        guard let logURL = start(key: key, port: port, workspace: workspace) else { return }
        rebuildMenu()
        let p = servers[key]!.process
        DispatchQueue.global().async {
            for _ in 0..<60 {
                if Self.answersAsShrugbit(port: port) { DispatchQueue.main.async { self.browse(port, workspace: workspace) }; return }
                if !p.isRunning { break }
                usleep(500_000)
            }
            DispatchQueue.main.async { self.alert("Shrugbit did not start", "Choose \"Check this Mac...\" in the menu for what is missing.\n\nLog: \(logURL.path)") }
        }
    }

    /// Start one server. Closing the vault ends its process, so what it read leaves memory with it; this starts it again, locked.
    private func start(key: String, port: Int, workspace: String?) -> URL? {
        // Closes a door: without this flag, any program running as you can signal Node to open a debugger and read the open vault's memory.
        var args = ["--disable-sigusr1", entryURL.path, "serve", String(port)]
        if let w = workspace { args += ["--workspace", w] }
        let p = Process()
        p.executableURL = nodeURL
        p.arguments = args
        var serverEnv = env
        serverEnv["SHRUGBIT_HARD_LOCK"] = "1"
        serverEnv["SHRUGBIT_CLOSE_SIGNAL"] = "1"
        p.environment = serverEnv
        p.currentDirectoryURL = resources.appendingPathComponent("app")
        try? FileManager.default.createDirectory(at: logDir, withIntermediateDirectories: true)
        let logURL = logDir.appendingPathComponent("\(key.replacingOccurrences(of: "/", with: "-")).log")
        // Started again after a close, the log carries on: createFile would empty it.
        if !FileManager.default.fileExists(atPath: logURL.path) { FileManager.default.createFile(atPath: logURL.path, contents: nil) }
        if let h = try? FileHandle(forWritingTo: logURL) { h.seekToEndOfFile(); p.standardOutput = h; p.standardError = h }
        p.terminationHandler = { [weak self] done in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.rebuildMenu()
                // Ended on purpose (a clean exit or SIGTERM) and not quitting: the vault was closed. Start again, but never in a tight loop.
                let clean = done.terminationStatus == 0 || (done.terminationReason == .uncaughtSignal && done.terminationStatus == SIGTERM)
                guard !self.quitting, clean else { return }
                let now = Date()
                let recent = (self.restarts[key] ?? []).filter { now.timeIntervalSince($0) < 60 } + [now]
                self.restarts[key] = recent
                guard recent.count <= 8 else { self.alert("Shrugbit stopped", "It stopped \(recent.count) times in a minute, so it was not started again.\n\nLog: \(logURL.path)"); return }
                _ = self.start(key: key, port: port, workspace: workspace)
                self.rebuildMenu()
            }
        }
        do { try p.run() } catch { alert("Shrugbit could not start", "\(error.localizedDescription)\n\nLog: \(logURL.path)"); return nil }
        servers[key] = Server(name: key, port: port, process: p)
        return logURL
    }

    private func browse(_ port: Int, workspace: String?) {
        if env["SHRUGBIT_APP_NO_BROWSER"] == "1" { return }
        // The link carries this browser's key (2026-10-20): the server serves nothing to a browser without it.
        var args = [entryURL.path, "open", "--print"]
        if let w = workspace { args += ["--workspace", w] } else { args.append(String(port)) }
        let p = Process()
        p.executableURL = nodeURL
        p.arguments = args
        p.environment = env
        p.currentDirectoryURL = resources.appendingPathComponent("app")
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = FileHandle.nullDevice
        var link = "http://localhost:\(port)/"
        if (try? p.run()) != nil {
            p.waitUntilExit()
            let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if p.terminationStatus == 0, out.hasPrefix("http://localhost:\(port)/open?k=") { link = out }
        }
        NSWorkspace.shared.open(URL(string: link)!)
    }

    @objc private func newWorkspace() {
        let a = NSAlert()
        a.messageText = "New workspace"
        a.informativeText = "A separate vault with its own notes, Iron Chest and connections. Names are stored in plain text on this Mac, like folder names: use a neutral name if a client's name is confidential."
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
        field.placeholderString = "e.g. Work, or Client A"
        a.accessoryView = field
        a.addButton(withTitle: "Create")
        a.addButton(withTitle: "Cancel")
        NSApp.activate(ignoringOtherApps: true)
        guard a.runModal() == .alertFirstButtonReturn else { return }
        let name = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        let out = runCLI(["workspace", "create", name])
        rebuildMenu()
        if out.status == 0 { open(workspace: name) } else { alert("Could not create the workspace", out.text) }
    }

    @objc private func runDoctor() {
        let out = runCLI(["doctor", String(personalPort)])
        alert(out.status == 0 ? "This Mac is ready" : "Something needs fixing", out.text)
    }

    /// Runs `shrugbit demo` (a simulated person's vault on free ports of its own; it opens the browser itself) and stops it when chosen again or on Quit.
    @objc private func toggleDemo() {
        if let p = demo, p.isRunning { p.terminate(); return }
        let p = Process()
        p.executableURL = nodeURL
        p.arguments = ["--disable-sigusr1", entryURL.path, "demo"] + (env["SHRUGBIT_APP_NO_BROWSER"] == "1" ? ["--print"] : [])
        p.environment = env
        p.currentDirectoryURL = resources.appendingPathComponent("app")
        try? FileManager.default.createDirectory(at: logDir, withIntermediateDirectories: true)
        let logURL = logDir.appendingPathComponent("Shrugbit demo.log")
        FileManager.default.createFile(atPath: logURL.path, contents: nil)
        if let h = try? FileHandle(forWritingTo: logURL) { p.standardOutput = h; p.standardError = h }
        p.terminationHandler = { [weak self] done in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if self.demo === done { self.demo = nil }
                self.rebuildMenu()
                let clean = done.terminationStatus == 0 || (done.terminationReason == .uncaughtSignal && done.terminationStatus == SIGTERM)
                if !self.quitting && !clean { self.alert("The demo stopped", "It stopped by itself. It only ever used simulated notes, so nothing of yours was touched.\n\nLog: \(logURL.path)") }
            }
        }
        do { try p.run() } catch { try? "The demo program did not start: \(error.localizedDescription)\n".write(to: logURL, atomically: true, encoding: .utf8); alert("The demo could not start", "Shrugbit could not start its demo. What happened is written in this file:\n\(logURL.path)"); return }
        demo = p
        rebuildMenu()
    }

    @objc private func showLogs() {
        try? FileManager.default.createDirectory(at: logDir, withIntermediateDirectories: true)
        NSWorkspace.shared.open(logDir)
    }

    private func runCLI(_ args: [String]) -> (status: Int32, text: String) {
        let p = Process()
        p.executableURL = nodeURL
        p.arguments = [entryURL.path] + args
        p.environment = env
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = pipe
        do { try p.run() } catch { return (1, error.localizedDescription) }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return (p.terminationStatus, String(data: data, encoding: .utf8) ?? "")
    }

    private func alert(_ title: String, _ text: String) {
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        NSApp.activate(ignoringOtherApps: true)
        a.runModal()
    }

    // MARK: helpers

    static func answersAsShrugbit(port: Int) -> Bool {
        guard let url = URL(string: "http://127.0.0.1:\(port)/") else { return false }
        var req = URLRequest(url: url)
        req.timeoutInterval = 1.5
        let sem = DispatchSemaphore(value: 0)
        var ok = false
        URLSession.shared.dataTask(with: req) { data, _, _ in
            if let d = data, let s = String(data: d, encoding: .utf8), s.contains("Shrugbit") { ok = true }
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 2)
        return ok
    }

    /// The keyhole, drawn for the menu bar (a template image, so it follows light and dark menu bars).
    static func menuIcon() -> NSImage {
        let img = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { r in
            NSColor.black.setFill()
            NSBezierPath(roundedRect: r.insetBy(dx: 1.5, dy: 1.5), xRadius: 4.5, yRadius: 4.5).fill()
            NSGraphicsContext.current?.compositingOperation = .clear
            NSBezierPath(ovalIn: NSRect(x: 6.6, y: 4.4, width: 4.8, height: 4.8)).fill()
            let p = NSBezierPath()
            p.move(to: NSPoint(x: 7.8, y: 8.6)); p.line(to: NSPoint(x: 10.2, y: 8.6)); p.line(to: NSPoint(x: 11.1, y: 13.6)); p.line(to: NSPoint(x: 6.9, y: 13.6)); p.close()
            p.fill()
            return true
        }
        return img
    }

    static func dot(hex: String) -> NSImage {
        var v: UInt64 = 0
        Scanner(string: hex.replacingOccurrences(of: "#", with: "")).scanHexInt64(&v)
        let c = NSColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
        return NSImage(size: NSSize(width: 10, height: 10), flipped: false) { r in c.setFill(); NSBezierPath(ovalIn: r).fill(); return true }
    }
}

extension AppDelegate: NSMenuDelegate {
    // The workspace list and the running state are read again each time the menu opens.
    func menuNeedsUpdate(_ menu: NSMenu) { fill(menu) }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
