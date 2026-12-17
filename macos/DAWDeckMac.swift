import Cocoa
import ApplicationServices
import ServiceManagement
import WebKit

private final class FlippedView: NSView {
    override var isFlipped: Bool { true }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var statusItem: NSStatusItem!
    private let loginItem = SMAppService.mainApp
    private var serverProcess: Process?
    private var outputPipe: Pipe?
    private var pendingDownloads: [ObjectIdentifier: (tempURL: URL, suggestedFilename: String)] = [:]
    private var logLines: [String] = []
    private let maxLogLines = 200

    private var pairingCode: String = "대기 중..."
    private var addresses: [String] = []
    private var isRunning: Bool = false
    private var loadedCommandsCount: Int? = nil
    private var resolvedMappingPath: String? = nil
    private var autoPairAttemptedForCode: String? = nil
    private let port: Int = 8420

    // Menu bar items
    private var statusMenuItem: NSMenuItem!
    private var codeMenuItem: NSMenuItem!
    private var addressesMenuItem: NSMenuItem!
    private var axMenuItem: NSMenuItem!
    private var autoMenuItem: NSMenuItem!
    private var loginMenuItem: NSMenuItem!

    // Server management window UI
    private var mainWindow: NSWindow!
    private var winStatusLabel: NSTextField!
    private var winMappingLabel: NSTextField!
    private var winCodeLabel: NSTextField!
    private var winAddressesLabel: NSTextField!
    private var winAxButton: NSButton!
    private var winAutoButton: NSButton!
    private var winLoginButton: NSButton!
    private var winLoginSettingsButton: NSButton!
    private var winLogView: NSTextView!
    private var winReposStack: NSStackView!
    private var winReposHeight: NSLayoutConstraint!
    private var winRepoEntries: [RepoEntry] = []

    // 열려 있는 저장소 폴더 선택창. 하나만 연다.
    private var repoPanel: NSOpenPanel?

    // Embedded local client window UI
    private var deckWindow: NSWindow!
    private var deckWebView: WKWebView!
    private var deckPinButton: NSButton!
    private var isDeckFloating: Bool = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        // AppKit is handling the launch Apple event while this delegate method runs.
        let event = NSAppleEventManager.shared().currentAppleEvent
        let launchedAtLogin = event?.eventClass == kCoreEventClass
            && event?.eventID == kAEOpenApplication
            && event?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem

        setupAppMenu()
        setupMainWindow()
        setupStatusItem()
        refreshLoginItemStatus()
        cleanupOrphanedServerIfNeeded()
        startServer()
        if !launchedAtLogin {
            showDeckWindow()
        }
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        refreshPermissionStatus()
        refreshLoginItemStatus()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            showDeckWindow()
        }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        stopServer()
    }

    private func setupAppMenu() {
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(NSMenuItem(title: "로컬 데크 열기", action: #selector(showDeckWindow), keyEquivalent: "d"))
        appMenu.addItem(NSMenuItem(title: "서버 관리 창 열기", action: #selector(showMainWindow), keyEquivalent: "o"))
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(NSMenuItem(title: "DAW Deck 종료", action: #selector(quitApp), keyEquivalent: "q"))
        appMenuItem.submenu = appMenu

        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "편집")
        editMenu.addItem(NSMenuItem(title: "실행 취소", action: Selector(("undo:")), keyEquivalent: "z"))
        editMenu.addItem(NSMenuItem(title: "오려두기", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
        editMenu.addItem(NSMenuItem(title: "복사", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
        editMenu.addItem(NSMenuItem(title: "붙여넣기", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
        editMenu.addItem(NSMenuItem(title: "모두 선택", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
        editMenuItem.submenu = editMenu

        NSApp.mainMenu = mainMenu
    }

    private func setupMainWindow() {
        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 620, height: 660),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        win.title = "DAW Deck — 서버 관리"
        win.center()
        win.isReleasedWhenClosed = false
        win.backgroundColor = NSColor(srgbRed: 0x12/255.0, green: 0x13/255.0, blue: 0x17/255.0, alpha: 1)

        let root = NSView(frame: win.contentView!.bounds)
        root.autoresizingMask = [.width, .height]
        win.contentView = root

        let contentStack = NSStackView()
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        contentStack.orientation = .vertical
        contentStack.alignment = .leading
        contentStack.spacing = 10
        root.addSubview(contentStack)

        winStatusLabel = NSTextField(labelWithString: "서버 상태: 시작 중...")
        winStatusLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        winStatusLabel.textColor = .white

        winMappingLabel = NSTextField(labelWithString: "명령 매핑: 확인 중...")
        winMappingLabel.font = .systemFont(ofSize: 12, weight: .regular)
        winMappingLabel.textColor = NSColor(white: 0.78, alpha: 1)

        let codeRow = NSStackView()
        codeRow.orientation = .horizontal
        codeRow.spacing = 10
        codeRow.alignment = .centerY

        winCodeLabel = NSTextField(labelWithString: "연결 코드: ------")
        winCodeLabel.font = .monospacedDigitSystemFont(ofSize: 22, weight: .bold)
        winCodeLabel.textColor = NSColor(srgbRed: 0xf2/255.0, green: 0xa5/255.0, blue: 0x41/255.0, alpha: 1)

        let copyCodeBtn = NSButton(title: "코드 복사", target: self, action: #selector(copyPairingCode))
        copyCodeBtn.bezelStyle = .rounded

        let reissueBtn = NSButton(title: "새 코드 발급", target: self, action: #selector(reissueCode))
        reissueBtn.bezelStyle = .rounded

        codeRow.addArrangedSubview(winCodeLabel)
        codeRow.addArrangedSubview(copyCodeBtn)
        codeRow.addArrangedSubview(reissueBtn)

        winAddressesLabel = NSTextField(wrappingLabelWithString: "접속 주소: 확인 중...")
        winAddressesLabel.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        winAddressesLabel.textColor = NSColor(white: 0.85, alpha: 1)
        winAddressesLabel.isSelectable = true

        let btnRow1 = NSStackView()
        btnRow1.orientation = .horizontal
        btnRow1.spacing = 8

        let openDeckBtn = NSButton(title: "로컬 데크 열기", target: self, action: #selector(showDeckWindow))
        openDeckBtn.bezelStyle = .rounded

        let openBrowserBtn = NSButton(title: "브라우저에서 열기", target: self, action: #selector(openInBrowser))
        openBrowserBtn.bezelStyle = .rounded

        let copyAddrBtn = NSButton(title: "첫 주소 복사", target: self, action: #selector(copyFirstAddress))
        copyAddrBtn.bezelStyle = .rounded

        let restartBtn = NSButton(title: "서버 재시작", target: self, action: #selector(restartServer))
        restartBtn.bezelStyle = .rounded

        btnRow1.addArrangedSubview(openDeckBtn)
        btnRow1.addArrangedSubview(openBrowserBtn)
        btnRow1.addArrangedSubview(copyAddrBtn)
        btnRow1.addArrangedSubview(restartBtn)

        let btnRow2 = NSStackView()
        btnRow2.orientation = .horizontal
        btnRow2.spacing = 8

        winAxButton = NSButton(title: "손쉬운 사용 권한 확인", target: self, action: #selector(openAccessibilitySettings))
        winAxButton.bezelStyle = .rounded
        winAxButton.toolTip = "앱을 다시 빌드한 경우 시스템 설정 > 손쉬운 사용에서 DAW Deck 항목을 껐다 켜거나 제거 후 다시 추가하세요."

        winAutoButton = NSButton(title: "자동화(System Events) 권한 확인", target: self, action: #selector(requestAutomationPermission))
        winAutoButton.bezelStyle = .rounded
        winAutoButton.toolTip = "Studio Pro로 단축키를 보내려면 System Events 제어 권한이 필요합니다."

        btnRow2.addArrangedSubview(winAxButton)
        btnRow2.addArrangedSubview(winAutoButton)

        let loginRow = NSStackView()
        loginRow.orientation = .horizontal
        loginRow.spacing = 8
        winLoginButton = NSButton(checkboxWithTitle: "로그인 시 자동 시작", target: self, action: #selector(toggleLoginItem))
        winLoginButton.contentTintColor = .white
        winLoginSettingsButton = NSButton(title: "로그인 항목 설정 열기", target: self, action: #selector(openLoginItemSettings))
        winLoginSettingsButton.bezelStyle = .rounded
        loginRow.addArrangedSubview(winLoginButton)
        loginRow.addArrangedSubview(winLoginSettingsButton)

        // 저장소 (V1-E3d: 메뉴바 서브메뉴 대신 서버 관리 창에서 추가·제거)
        let reposHeaderRow = NSStackView()
        reposHeaderRow.orientation = .horizontal
        reposHeaderRow.spacing = 10
        reposHeaderRow.alignment = .centerY
        let reposHeader = NSTextField(labelWithString: "저장소")
        reposHeader.font = .systemFont(ofSize: 12, weight: .medium)
        reposHeader.textColor = NSColor(white: 0.65, alpha: 1)
        let addRepoBtn = NSButton(title: "+ 저장소 추가…", target: self, action: #selector(addRepo))
        addRepoBtn.bezelStyle = .rounded
        reposHeaderRow.addArrangedSubview(reposHeader)
        reposHeaderRow.addArrangedSubview(addRepoBtn)

        winReposStack = NSStackView()
        winReposStack.orientation = .vertical
        winReposStack.alignment = .leading
        winReposStack.spacing = 6
        winReposStack.translatesAutoresizingMaskIntoConstraints = false

        // 저장소가 많아도 창 밖으로 넘치지 않게 높이를 제한하고 스크롤한다.
        let reposScroll = NSScrollView()
        reposScroll.translatesAutoresizingMaskIntoConstraints = false
        reposScroll.hasVerticalScroller = true
        reposScroll.drawsBackground = false
        reposScroll.borderType = .noBorder
        let reposDoc = FlippedView()
        reposDoc.translatesAutoresizingMaskIntoConstraints = false
        reposDoc.addSubview(winReposStack)
        reposScroll.documentView = reposDoc
        NSLayoutConstraint.activate([
            winReposStack.topAnchor.constraint(equalTo: reposDoc.topAnchor),
            winReposStack.bottomAnchor.constraint(equalTo: reposDoc.bottomAnchor),
            winReposStack.leadingAnchor.constraint(equalTo: reposDoc.leadingAnchor),
            winReposStack.trailingAnchor.constraint(equalTo: reposDoc.trailingAnchor),
            reposDoc.widthAnchor.constraint(equalTo: reposScroll.contentView.widthAnchor),
        ])
        winReposHeight = reposScroll.heightAnchor.constraint(equalToConstant: 24)

        let logHeader = NSTextField(labelWithString: "서버 로그")
        logHeader.font = .systemFont(ofSize: 12, weight: .medium)
        logHeader.textColor = NSColor(white: 0.65, alpha: 1)

        let scroll = NSScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder

        let tv = NSTextView()
        tv.isEditable = false
        tv.font = .monospacedSystemFont(ofSize: 11.5, weight: .regular)
        tv.backgroundColor = NSColor(srgbRed: 0x0b/255.0, green: 0x0c/255.0, blue: 0x0f/255.0, alpha: 1)
        tv.textColor = NSColor(white: 0.88, alpha: 1)
        tv.autoresizingMask = [.width]
        scroll.documentView = tv
        winLogView = tv

        contentStack.addArrangedSubview(winStatusLabel)
        contentStack.addArrangedSubview(winMappingLabel)
        contentStack.addArrangedSubview(codeRow)
        contentStack.addArrangedSubview(winAddressesLabel)
        contentStack.addArrangedSubview(btnRow1)
        contentStack.addArrangedSubview(btnRow2)
        contentStack.addArrangedSubview(loginRow)
        contentStack.addArrangedSubview(reposHeaderRow)
        contentStack.addArrangedSubview(reposScroll)
        contentStack.addArrangedSubview(logHeader)
        contentStack.addArrangedSubview(scroll)

        NSLayoutConstraint.activate([
            contentStack.topAnchor.constraint(equalTo: root.topAnchor, constant: 16),
            contentStack.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -16),
            contentStack.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 16),
            contentStack.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -16),
            scroll.widthAnchor.constraint(equalTo: contentStack.widthAnchor),
            reposScroll.widthAnchor.constraint(equalTo: contentStack.widthAnchor),
            winReposHeight,
            scroll.heightAnchor.constraint(greaterThanOrEqualToConstant: 210),
        ])

        mainWindow = win
        rebuildReposSection()
    }

    private func setupDeckWindow() {
        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 960, height: 640),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        win.title = "DAW Deck"
        win.minSize = NSSize(width: 420, height: 380)
        win.center()
        win.isReleasedWhenClosed = false
        win.backgroundColor = NSColor(srgbRed: 0x0e/255.0, green: 0x0f/255.0, blue: 0x12/255.0, alpha: 1)

        let root = NSView(frame: win.contentView!.bounds)
        root.autoresizingMask = [.width, .height]
        win.contentView = root

        let bar = NSView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.wantsLayer = true
        bar.layer?.backgroundColor = NSColor(srgbRed: 0x16/255.0, green: 0x18/255.0, blue: 0x1d/255.0, alpha: 1).cgColor
        root.addSubview(bar)

        let barStack = NSStackView()
        barStack.translatesAutoresizingMaskIntoConstraints = false
        barStack.orientation = .horizontal
        barStack.alignment = .centerY
        barStack.spacing = 8
        bar.addSubview(barStack)

        let titleLabel = NSTextField(labelWithString: "로컬 컨트롤러 (localhost:\(port))")
        titleLabel.font = .systemFont(ofSize: 12, weight: .medium)
        titleLabel.textColor = NSColor(white: 0.72, alpha: 1)

        let spacer = NSView()
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)

        let reloadBtn = NSButton(title: "새로고침", target: self, action: #selector(reloadDeckView))
        reloadBtn.bezelStyle = .rounded
        reloadBtn.controlSize = .small

        deckPinButton = NSButton(title: "항상 위에: 꺼짐", target: self, action: #selector(toggleDeckFloating))
        deckPinButton.bezelStyle = .rounded
        deckPinButton.controlSize = .small

        let serverWinBtn = NSButton(title: "서버 관리", target: self, action: #selector(showMainWindow))
        serverWinBtn.bezelStyle = .rounded
        serverWinBtn.controlSize = .small

        barStack.addArrangedSubview(titleLabel)
        barStack.addArrangedSubview(spacer)
        barStack.addArrangedSubview(reloadBtn)
        barStack.addArrangedSubview(deckPinButton)
        barStack.addArrangedSubview(serverWinBtn)

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        let wv = WKWebView(frame: .zero, configuration: config)
        wv.translatesAutoresizingMaskIntoConstraints = false
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.setValue(false, forKey: "drawsBackground")
        root.addSubview(wv)
        deckWebView = wv

        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: root.topAnchor),
            bar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            bar.heightAnchor.constraint(equalToConstant: 36),

            barStack.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 12),
            barStack.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -12),
            barStack.centerYAnchor.constraint(equalTo: bar.centerYAnchor),

            wv.topAnchor.constraint(equalTo: bar.bottomAnchor),
            wv.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            wv.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            wv.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        ])

        deckWindow = win
    }

    @objc private func showMainWindow() {
        refreshLoginItemStatus()
        rebuildReposSection()
        mainWindow.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        refreshPermissionStatus()
    }

    @objc private func showDeckWindow() {
        if deckWindow == nil {
            setupDeckWindow()
        }
        deckWindow.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if deckWebView.url == nil && isRunning {
            loadDeckURL()
        }
    }

    @objc private func reloadDeckView() {
        loadDeckURL()
    }

    @objc private func toggleDeckFloating() {
        isDeckFloating.toggle()
        deckWindow.level = isDeckFloating ? .floating : .normal
        deckPinButton.title = isDeckFloating ? "항상 위에: 켜짐" : "항상 위에: 꺼짐"
    }

    private func loadDeckURL() {
        guard let url = URL(string: "http://localhost:\(port)/") else { return }
        deckWebView.load(URLRequest(url: url))
    }

    // MARK: - WKNavigationDelegate, WKUIDelegate & WKDownloadDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        preferences: WKWebpagePreferences,
        decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void
    ) {
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download, preferences)
        } else {
            decisionHandler(.allow, preferences)
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        if navigationResponse.canShowMIMEType {
            decisionHandler(.allow)
        } else {
            decisionHandler(.download)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let rawName = URL(fileURLWithPath: suggestedFilename).lastPathComponent
        let safeName = rawName.isEmpty ? "profile.json" : rawName
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("dawdeck-dl-\(UUID().uuidString)", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
            let tempURL = tempDir.appendingPathComponent(safeName)
            pendingDownloads[ObjectIdentifier(download)] = (tempURL: tempURL, suggestedFilename: safeName)
            completionHandler(tempURL)
        } catch {
            appendLog("[다운로드] 임시 경로 생성 실패: \(error.localizedDescription)")
            completionHandler(nil)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let entry = pendingDownloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let tempDir = entry.tempURL.deletingLastPathComponent()

        let panel = NSSavePanel()
        panel.nameFieldStringValue = entry.suggestedFilename
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: deckWindow) { [weak self] response in
            defer { try? FileManager.default.removeItem(at: tempDir) }
            guard response == .OK, let destURL = panel.url else { return }
            do {
                let fm = FileManager.default
                if fm.fileExists(atPath: destURL.path) {
                    try fm.removeItem(at: destURL)
                }
                try fm.moveItem(at: entry.tempURL, to: destURL)
                self?.appendLog("[다운로드] 저장 완료: \(destURL.path)")
            } catch {
                self?.appendLog("[다운로드] 저장 실패: \(error.localizedDescription)")
            }
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let entry = pendingDownloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: entry.tempURL.deletingLastPathComponent())
        }
        appendLog("[다운로드] 실패: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        attemptLocalAutoPairIfNeeded()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        appendLog("[클라이언트] 로컬 페이지 로드 대기 중: \(error.localizedDescription)")
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: deckWindow) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    private func attemptLocalAutoPairIfNeeded() {
        let code = pairingCode
        guard code.count == 6, Int(code) != nil else { return }
        guard autoPairAttemptedForCode != code else { return }

        let js = """
        const stRes = await fetch('/api/v1/status', { credentials: 'same-origin' });
        const st = await stRes.json();
        if (st && st.paired) return { status: 'already_paired' };
        const res = await fetch('/api/v1/pair', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: code, deviceName: 'Mac 로컬 클라이언트' })
        });
        if (!res.ok) return { status: 'pair_failed', httpStatus: res.status };
        let nextCode = '';
        try {
          const codeRes = await fetch('/api/v1/pairing-codes', {
            method: 'POST',
            credentials: 'same-origin'
          });
          if (codeRes.ok) {
            const data = await codeRes.json();
            if (data && typeof data.code === 'string') nextCode = data.code;
          }
        } catch (_) {}
        return { status: 'paired', nextCode: nextCode };
        """
        autoPairAttemptedForCode = code
        deckWebView.callAsyncJavaScript(js, arguments: ["code": code], in: nil, in: .page) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .failure(let error):
                    self.appendLog("[클라이언트] 자동 연결 확인 오류: \(error.localizedDescription)")
                case .success(let value):
                    guard let dict = value as? [String: Any], let status = dict["status"] as? String else { return }
                    if status == "paired" {
                        guard self.pairingCode == code else { return }
                        if let nextCode = dict["nextCode"] as? String, nextCode.count == 6, Int(nextCode) != nil {
                            self.pairingCode = nextCode
                            self.autoPairAttemptedForCode = nextCode
                            self.appendLog("[연결 코드] 로컬 자동 연결 완료 — 폰/아이패드용 새 연결 코드 발급: \(nextCode)")
                        } else {
                            self.pairingCode = "사용됨 (새 코드 발급 필요)"
                            self.appendLog("[연결 코드] 로컬 자동 연결 완료 — 새 코드 자동 발급에 실패해 '새 코드 발급'이 필요합니다.")
                        }
                        self.updateUI()
                        self.loadDeckURL()
                    } else if status == "pair_failed" {
                        let httpStatus = dict["httpStatus"] as? Int ?? 0
                        self.appendLog("[클라이언트] 자동 연결 실패: HTTP \(httpStatus)")
                    }
                }
            }
        }
    }

    private func setupStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            if let img = NSImage(systemSymbolName: "square.grid.2x2.fill", accessibilityDescription: "DAW Deck") {
                img.isTemplate = true
                button.image = img
            } else {
                button.title = "DD"
            }
        }

        let menu = NSMenu()
        let showDeckItem = NSMenuItem(title: "로컬 데크 열기", action: #selector(showDeckWindow), keyEquivalent: "d")
        showDeckItem.target = self
        menu.addItem(showDeckItem)

        let showItem = NSMenuItem(title: "서버 관리 창 열기", action: #selector(showMainWindow), keyEquivalent: "")
        showItem.target = self
        menu.addItem(showItem)
        menu.addItem(NSMenuItem.separator())

        statusMenuItem = NSMenuItem(title: "DAW Deck: 시작 중...", action: nil, keyEquivalent: "")
        statusMenuItem.isEnabled = false
        menu.addItem(statusMenuItem)

        codeMenuItem = NSMenuItem(title: "연결 코드: -", action: #selector(copyPairingCode), keyEquivalent: "")
        codeMenuItem.target = self
        menu.addItem(codeMenuItem)

        let reissueItem = NSMenuItem(title: "새 연결 코드 발급", action: #selector(reissueCode), keyEquivalent: "r")
        reissueItem.target = self
        menu.addItem(reissueItem)

        menu.addItem(NSMenuItem.separator())

        addressesMenuItem = NSMenuItem(title: "접속 주소 없음", action: nil, keyEquivalent: "")
        addressesMenuItem.submenu = NSMenu()
        menu.addItem(addressesMenuItem)

        let reposItem = NSMenuItem(title: "저장소 관리…", action: #selector(showMainWindow), keyEquivalent: "")
        reposItem.target = self
        menu.addItem(reposItem)

        let openBrowserItem = NSMenuItem(title: "브라우저에서 열기 (localhost:8420)", action: #selector(openInBrowser), keyEquivalent: "o")
        openBrowserItem.target = self
        menu.addItem(openBrowserItem)

        menu.addItem(NSMenuItem.separator())

        axMenuItem = NSMenuItem(title: "손쉬운 사용 권한 확인...", action: #selector(openAccessibilitySettings), keyEquivalent: "")
        axMenuItem.target = self
        menu.addItem(axMenuItem)

        autoMenuItem = NSMenuItem(title: "자동화(System Events) 권한 확인...", action: #selector(requestAutomationPermission), keyEquivalent: "")
        autoMenuItem.target = self
        menu.addItem(autoMenuItem)

        loginMenuItem = NSMenuItem(title: "로그인 시 자동 시작", action: #selector(toggleLoginItem), keyEquivalent: "")
        loginMenuItem.target = self
        menu.addItem(loginMenuItem)

        let restartItem = NSMenuItem(title: "서버 재시작", action: #selector(restartServer), keyEquivalent: "")
        restartItem.target = self
        menu.addItem(restartItem)

        menu.addItem(NSMenuItem.separator())

        let quitItem = NSMenuItem(title: "DAW Deck 종료", action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)

        menu.delegate = self
        statusItem.menu = menu
    }

    func menuWillOpen(_ menu: NSMenu) {
        refreshLoginItemStatus()
    }

    // MARK: - 저장소 (V1-E3 명세 §4)

    private var repoStore: RepoStore {
        RepoStore(fileURL: dataDirectoryURL.appendingPathComponent("repos.json"))
    }

    private func rebuildReposSection() {
        guard let stack = winReposStack else { return }
        // 내용 높이만큼 보이되 150pt를 넘으면 스크롤한다.
        defer {
            stack.layoutSubtreeIfNeeded()
            winReposHeight.constant = min(max(stack.fittingSize.height, 24), 150)
        }
        stack.arrangedSubviews.forEach { stack.removeArrangedSubview($0); $0.removeFromSuperview() }
        winRepoEntries = []

        func note(_ text: String) -> NSTextField {
            let label = NSTextField(wrappingLabelWithString: text)
            label.font = .systemFont(ofSize: 12)
            label.textColor = NSColor(white: 0.78, alpha: 1)
            return label
        }

        do {
            winRepoEntries = try repoStore.list()
        } catch {
            stack.addArrangedSubview(note("repos.json을 읽을 수 없어요. 파일을 확인한 뒤 다시 열어 주세요."))
            return
        }
        if winRepoEntries.isEmpty {
            stack.addArrangedSubview(note("등록된 저장소가 없어요. + 저장소 추가…로 git 폴더를 고르세요."))
            return
        }
        for (index, entry) in winRepoEntries.enumerated() {
            let row = NSStackView()
            row.orientation = .horizontal
            row.spacing = 10
            row.alignment = .centerY

            let text = NSStackView()
            text.orientation = .vertical
            text.alignment = .leading
            text.spacing = 1
            let name = NSTextField(labelWithString: entry.problem == nil ? entry.name : "⚠️ \(entry.name)")
            name.font = .systemFont(ofSize: 13, weight: .semibold)
            name.textColor = .white
            let path = NSTextField(labelWithString: abbreviatedPath(entry.path))
            path.font = .monospacedSystemFont(ofSize: 11.5, weight: .regular)
            path.textColor = NSColor(white: 0.78, alpha: 1)
            path.lineBreakMode = .byTruncatingMiddle
            text.addArrangedSubview(name)
            text.addArrangedSubview(path)
            switch entry.problem {
            case .folderMissing: text.addArrangedSubview(note("git 폴더를 찾을 수 없어요"))
            case .invalidId: text.addArrangedSubview(note("저장소 ID가 겹치거나 올바르지 않아요"))
            case nil: break
            }
            text.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

            let remove = NSButton(title: "제거", target: self, action: #selector(removeRepo(_:)))
            remove.bezelStyle = .rounded
            remove.tag = index
            remove.setContentHuggingPriority(.required, for: .horizontal)

            row.addArrangedSubview(text)
            row.addArrangedSubview(remove)
            stack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }
    }

    private func abbreviatedPath(_ path: String) -> String {
        (path as NSString).abbreviatingWithTildeInPath
    }

    @objc private func addRepo() {
        NSApp.activate(ignoringOtherApps: true)
        if let repoPanel {
            repoPanel.makeKeyAndOrderFront(nil)
            return
        }
        do {
            _ = try repoStore.list()
        } catch {
            showRepoError(error)
            return
        }

        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.canCreateDirectories = false
        panel.prompt = "추가"
        panel.message = "git 작업 폴더를 고르세요"
        repoPanel = panel
        panel.begin { [weak self] response in
            guard let self else { return }
            self.repoPanel = nil
            guard response == .OK, let folder = panel.url else { return }
            let inherited = ProcessInfo.processInfo.environment
            let environment = inherited.merging([
                "PATH": self.searchPath(nodePath: self.findNodeExecutable(), inherited: inherited["PATH"]),
            ]) { _, new in new }
            DispatchQueue.global(qos: .userInitiated).async {
                let status = RepoStore.gitRootStatus(of: folder, environment: environment)
                DispatchQueue.main.async { self.finishAddingRepo(folder, status: status) }
            }
        }
    }

    private func finishAddingRepo(_ folder: URL, status: GitRootStatus) {
        switch status {
        case .root:
            break
        case .notGit:
            offerAnotherRepo("git 저장소가 아니에요", "선택한 폴더에 .git이 없어요. git 작업 폴더를 골라 주세요.")
            return
        case .unknown(let reason):
            appendLog("[저장소] git 확인 실패: \(reason)")
            offerAnotherRepo("git 저장소인지 확인하지 못했어요", "이 Mac에서 git을 실행할 수 있는지 확인한 뒤 다시 시도하세요.")
            return
        }

        do {
            do {
                _ = try ensureDataDirectory()
            } catch {
                throw RepoStoreError.writeFailed(error)
            }
            let entry = try repoStore.add(folder: folder)
            rebuildReposSection()
            appendLog("[저장소] 추가: \(entry.name) (\(entry.repoId))")
            showRepoAlert("저장소를 추가했어요", "기기의 편집 모드에서 버튼을 누르고 저장소로 \(entry.name)을 고르세요.")
        } catch {
            rebuildReposSection()
            showRepoError(error)
        }
    }

    @objc private func removeRepo(_ sender: NSButton) {
        guard winRepoEntries.indices.contains(sender.tag) else { return }
        let entry = winRepoEntries[sender.tag]
        do {
            if try repoStore.remove(repoId: entry.repoId, path: entry.path) {
                appendLog("[저장소] 제거: \(entry.name) (\(entry.repoId))")
            }
            rebuildReposSection()
        } catch {
            rebuildReposSection()
            showRepoError(error)
        }
    }

    private func showRepoError(_ error: Error) {
        switch error {
        case RepoStoreError.duplicate(let entry):
            showRepoAlert("이미 등록된 저장소예요", "\(entry.name) (\(abbreviatedPath(entry.path)))은 이미 목록에 있어요.")
        case RepoStoreError.writeFailed(let cause):
            appendLog("[저장소] 저장 실패: \(cause.localizedDescription)")
            showRepoAlert("저장소 목록을 저장하지 못했어요", "기존 목록은 그대로예요. \(cause.localizedDescription)")
        default:
            appendLog("[저장소] 목록 읽기 실패: \(error)")
            showRepoAlert("저장소 목록을 읽을 수 없어요", "저장소 목록 파일(repos.json)을 읽을 수 없어 수정하지 않았어요. 파일을 확인한 뒤 다시 시도하세요.")
        }
    }

    private func showRepoAlert(_ title: String, _ message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "확인")
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
    }

    private func offerAnotherRepo(_ title: String, _ message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "다시 고르기")
        alert.addButton(withTitle: "닫기").keyEquivalent = "\u{1b}"
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertFirstButtonReturn { addRepo() }
    }

    private func refreshLoginItemStatus() {
        let status = loginItem.status
        let state: NSControl.StateValue = status == .enabled ? .on : .off
        let statusText: String
        switch status {
        case .enabled:
            statusText = "켜짐"
        case .notRegistered, .notFound:
            statusText = "꺼짐"
        case .requiresApproval:
            statusText = "시스템 설정 > 로그인 항목에서 승인 필요"
        @unknown default:
            statusText = "상태 확인 필요"
        }

        loginMenuItem.title = status == .enabled || status == .notRegistered || status == .notFound
            ? "로그인 시 자동 시작"
            : "로그인 시 자동 시작 (\(statusText))"
        loginMenuItem.state = state
        winLoginButton.title = "로그인 시 자동 시작: \(statusText)"
        winLoginButton.state = state
        winLoginSettingsButton.isHidden = status != .requiresApproval
    }

    @objc private func toggleLoginItem() {
        defer { refreshLoginItemStatus() }
        do {
            if loginItem.status == .enabled {
                try loginItem.unregister()
            } else {
                try loginItem.register()
            }
        } catch {
            appendLog("[오류] 로그인 시 자동 시작 변경 실패: \(error.localizedDescription)")
        }
    }

    @objc private func openLoginItemSettings() {
        SMAppService.openSystemSettingsLoginItems()
    }

    private func cleanupOrphanedServerIfNeeded() {
        let killer = Process()
        killer.executableURL = URL(fileURLWithPath: "/usr/bin/pkill")
        killer.arguments = ["-f", "DAW Deck.app/Contents/Resources/server/app/server.js"]
        try? killer.run()
        killer.waitUntilExit()
    }

    private func automationPermissionStatus(askUser: Bool) -> OSStatus {
        guard let target = NSAppleEventDescriptor(bundleIdentifier: "com.apple.systemevents").aeDesc else {
            return OSStatus(procNotFound)
        }
        return AEDeterminePermissionToAutomateTarget(target, typeWildCard, typeWildCard, askUser)
    }

    private func refreshPermissionStatus() {
        let axTrusted = AXIsProcessTrusted()
        axMenuItem.title = axTrusted
            ? "손쉬운 사용 권한: 허용됨"
            : "⚠️ 손쉬운 사용 권한 필요 (클릭하여 설정 열기)"
        winAxButton.title = axTrusted ? "손쉬운 사용: 허용됨" : "손쉬운 사용 권한 허용하기"

        let aeStatus = automationPermissionStatus(askUser: false)
        switch aeStatus {
        case noErr:
            autoMenuItem.title = "자동화(System Events): 허용됨"
            winAutoButton.title = "자동화(System Events): 허용됨"
        case OSStatus(errAEEventNotPermitted):
            autoMenuItem.title = "⚠️ 자동화 권한 거부됨 (설정에서 허용 필요)"
            winAutoButton.title = "자동화 권한 설정 열기"
        default:
            autoMenuItem.title = "⚠️ 자동화(System Events) 권한 확인 필요"
            winAutoButton.title = "자동화 권한 요청하기"
        }
    }

    private func findNodeExecutable() -> String? {
        let candidates = [
            "/usr/local/bin/node",
            "/opt/homebrew/bin/node",
            "/usr/bin/node"
        ]
        for path in candidates where FileManager.default.isExecutableFile(atPath: path) {
            return path
        }
        let nvmDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".nvm/versions/node").path
        if let versions = try? FileManager.default.contentsOfDirectory(atPath: nvmDir) {
            for v in versions.sorted(by: { $0.compare($1, options: .numeric) == .orderedDescending }) {
                let p = "\(nvmDir)/\(v)/bin/node"
                if FileManager.default.isExecutableFile(atPath: p) {
                    return p
                }
            }
        }
        return nil
    }

    private func resolveMappingPath(resourceURL: URL, env: [String: String]) -> String? {
        let fm = FileManager.default
        let home = fm.homeDirectoryForCurrentUser
        var candidates: [String] = []
        if let explicit = env["MAPPING"], !explicit.isEmpty {
            candidates.append(explicit)
        }
        candidates.append(home.appendingPathComponent("Documents/DAW Deck/out/mapping.json").path)
        candidates.append(home.appendingPathComponent("code/streamdeckstyle/out/mapping.json").path)
        candidates.append(resourceURL.appendingPathComponent("server/out/mapping.json").path)
        for path in candidates where fm.fileExists(atPath: path) {
            return path
        }
        return nil
    }

    private var dataDirectoryURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent("DAW Deck/data", isDirectory: true)
    }

    private func ensureDataDirectory() throws -> URL {
        let dataDir = dataDirectoryURL
        try FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
        return dataDir
    }

    /// 서버와 저장소 확인이 같은 git을 찾도록 함께 쓴다.
    private func searchPath(nodePath: String?, inherited: String?) -> String {
        let home = FileManager.default.homeDirectoryForCurrentUser
        let inheritedPath = inherited?.split(separator: ":") ?? []
        let systemPath = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        let pathEntries = [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            home.appendingPathComponent(".local/bin").path,
            home.appendingPathComponent("config/bin").path,
            nodePath.map { URL(fileURLWithPath: $0).deletingLastPathComponent().path },
        ].compactMap { $0 } + (inheritedPath.isEmpty ? systemPath : inheritedPath.map(String.init))
        var seen = Set<String>()
        return pathEntries.filter { seen.insert($0).inserted }.joined(separator: ":")
    }

    private func serverEnvironment(nodePath: String, dataDir: URL) -> [String: String] {
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = searchPath(nodePath: nodePath, inherited: env["PATH"])

        let settingsURL = dataDir.appendingPathComponent("env.json")
        do {
            let data = try Data(contentsOf: settingsURL)
            if let settings = try JSONSerialization.jsonObject(with: data) as? [String: Any] {
                let allowedKeys = [
                    "DAW_BUNDLE_ID", "SDS_VSCODE_BUNDLE_ID", "SDS_CONFIG_DIR", "SDS_BASH",
                    "SDS_CODEX_BIN", "SDS_CLAUDE_BIN", "SDS_GEMINI_BIN",
                    "SDS_PR_REVIEW_AUTO_PUSH", "SDS_AI_TIMEOUT_MS",
                ]
                for key in allowedKeys {
                    guard let value = settings[key] else { continue }
                    guard let string = value as? String, !string.utf8.contains(0) else {
                        appendLog("[경고] env.json의 \(key) 값을 환경변수로 전달할 수 없습니다. 기본 설정을 사용합니다.")
                        continue
                    }
                    env[key] = string
                }
            } else {
                appendLog("[경고] env.json은 JSON 객체여야 합니다. 기본 설정을 사용합니다.")
            }
        } catch where (error as? CocoaError)?.code == .fileReadNoSuchFile {
            // The optional file is normally absent.
        } catch {
            appendLog("[경고] env.json을 읽을 수 없습니다. 기본 설정을 사용합니다. (\((error as NSError).code))")
        }

        env["PORT"] = String(port)
        env["SDS_DATA_DIR"] = dataDir.path
        return env
    }

    private func startServer() {
        stopServer()
        addresses = []
        pairingCode = "시작 중..."
        loadedCommandsCount = nil
        resolvedMappingPath = nil
        autoPairAttemptedForCode = nil
        updateUI()

        guard let nodePath = findNodeExecutable() else {
            appendLog("[오류] Node.js를 찾을 수 없습니다. /usr/local/bin/node 또는 Homebrew node가 필요합니다.")
            winStatusLabel.stringValue = "서버 상태: 오류 (Node.js 없음)"
            statusMenuItem.title = "오류: Node.js 없음"
            return
        }

        guard let resourceURL = Bundle.main.resourceURL else {
            appendLog("[오류] 앱 리소스 경로를 찾을 수 없습니다.")
            return
        }

        let serverDir = resourceURL.appendingPathComponent("server/app", isDirectory: true)
        let serverJS = serverDir.appendingPathComponent("server.js")
        guard FileManager.default.fileExists(atPath: serverJS.path) else {
            appendLog("[오류] server.js 없음: \(serverJS.path)")
            return
        }

        let dataDir: URL
        do {
            dataDir = try ensureDataDirectory()
        } catch {
            appendLog("[오류] 앱 데이터 폴더를 만들 수 없습니다: \(error.localizedDescription)")
            return
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodePath)
        proc.arguments = [serverJS.path]
        proc.currentDirectoryURL = serverDir

        var env = serverEnvironment(nodePath: nodePath, dataDir: dataDir)
        if let mappingPath = resolveMappingPath(resourceURL: resourceURL, env: env) {
            env["MAPPING"] = mappingPath
            resolvedMappingPath = mappingPath
            appendLog("[매핑] 사용 경로: \(mappingPath)")
        } else {
            appendLog("[경고] mapping.json을 찾지 못했습니다. (~/Documents/DAW Deck/out/mapping.json 확인 필요)")
        }
        proc.environment = env

        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = pipe
        outputPipe = pipe

        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            guard let text = String(data: data, encoding: .utf8) else { return }
            DispatchQueue.main.async {
                guard let self, self.outputPipe === pipe else { return }
                self.handleOutput(text)
            }
        }

        proc.terminationHandler = { [weak self] process in
            DispatchQueue.main.async {
                guard let self, self.serverProcess === process else { return }
                self.outputPipe?.fileHandleForReading.readabilityHandler = nil
                self.outputPipe = nil
                self.serverProcess = nil
                self.isRunning = false
                self.appendLog("[종료] 서버 종료됨 (코드 \(process.terminationStatus))")
                self.updateUI()
            }
        }

        do {
            try proc.run()
            serverProcess = proc
            isRunning = true
            appendLog("[시작] \(nodePath) \(serverJS.path) (PORT=\(port))")
            updateUI()
        } catch {
            pipe.fileHandleForReading.readabilityHandler = nil
            outputPipe = nil
            proc.terminationHandler = nil
            appendLog("[오류] 서버 실행 실패: \(error.localizedDescription)")
            updateUI()
        }
    }

    private func stopServer() {
        outputPipe?.fileHandleForReading.readabilityHandler = nil
        outputPipe = nil
        if let proc = serverProcess {
            proc.terminationHandler = nil
            if proc.isRunning {
                proc.terminate()
                proc.waitUntilExit()
            }
        }
        serverProcess = nil
        isRunning = false
    }

    private func handleOutput(_ text: String) {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var serverBecameReady = false
        for line in lines where !line.isEmpty {
            appendLog(line)
            if line.contains("DAW Deck 실행 중") {
                serverBecameReady = true
            }
            if let range = line.range(of: #"플러그인\s*(\d+)개 로드"#, options: .regularExpression) {
                let matched = String(line[range])
                if let numRange = matched.range(of: #"\d+"#, options: .regularExpression),
                   let count = Int(matched[numRange]) {
                    loadedCommandsCount = count
                }
            }
            if let range = line.range(of: #"연결 코드:\s*(\d{6})"#, options: .regularExpression) {
                let matched = String(line[range])
                if let codeRange = matched.range(of: #"\d{6}"#, options: .regularExpression) {
                    pairingCode = String(matched[codeRange])
                }
            }
            if let urlRange = line.range(of: #"http://[^\s]+"#, options: .regularExpression) {
                let url = String(line[urlRange])
                if !addresses.contains(url) {
                    addresses.append(url)
                }
            }
            if line.contains("(1002)") {
                appendLog("[권한 안내] 키 전송 권한(1002)이 거부되었습니다. 시스템 설정 > 개인정보 보호 및 보안 > 손쉬운 사용에서 DAW Deck을 허용하세요. (앱을 다시 빌드했다면 기존 항목을 삭제 후 재추가)")
            } else if line.contains("-1743") {
                appendLog("[권한 안내] 자동화 권한(-1743)이 거부되었습니다. 시스템 설정 > 개인정보 보호 및 보안 > 자동화에서 DAW Deck → System Events를 허용하세요.")
            }
        }
        updateUI()
        if serverBecameReady, deckWindow?.isVisible == true {
            loadDeckURL()
        }
    }

    private func appendLog(_ line: String) {
        logLines.append(line)
        if logLines.count > maxLogLines {
            logLines.removeFirst(logLines.count - maxLogLines)
        }
        winLogView.string = logLines.joined(separator: "\n")
        winLogView.scrollToEndOfDocument(nil)
    }

    private func updateUI() {
        let countSuffix = loadedCommandsCount.map { " · 명령 \($0)개" } ?? ""
        statusMenuItem.title = isRunning ? "DAW Deck: 실행 중 (:\(port)\(countSuffix))" : "DAW Deck: 중지됨"
        codeMenuItem.title = "연결 코드: \(pairingCode) (클릭하여 복사)"
        winStatusLabel.stringValue = isRunning ? "서버 상태: 실행 중 (포트 \(port)\(countSuffix))" : "서버 상태: 중지됨"
        winCodeLabel.stringValue = "연결 코드: \(pairingCode)"

        if let count = loadedCommandsCount, let path = resolvedMappingPath {
            winMappingLabel.stringValue = "명령 매핑: \(count)개 로드됨 (\(path))"
            winMappingLabel.textColor = count > 0
                ? NSColor(srgbRed: 0x56/255.0, green: 0xd3/255.0, blue: 0x64/255.0, alpha: 1)
                : NSColor(srgbRed: 0xf2/255.0, green: 0xa5/255.0, blue: 0x41/255.0, alpha: 1)
        } else if let path = resolvedMappingPath {
            winMappingLabel.stringValue = "명령 매핑: 로드 중 (\(path))"
            winMappingLabel.textColor = NSColor(white: 0.78, alpha: 1)
        } else {
            winMappingLabel.stringValue = "명령 매핑: mapping.json 없음 (명령 실행 칸이 비어 있게 됩니다)"
            winMappingLabel.textColor = NSColor(srgbRed: 0xf8/255.0, green: 0x51/255.0, blue: 0x49/255.0, alpha: 1)
        }

        let sub = NSMenu()
        if addresses.isEmpty {
            addressesMenuItem.title = "접속 주소 (검색 중...)"
            winAddressesLabel.stringValue = "접속 주소: 확인 중..."
        } else {
            addressesMenuItem.title = "폰/아이패드 접속 주소 (\(addresses.count))"
            winAddressesLabel.stringValue = "폰/아이패드 접속 주소:\n" + addresses.joined(separator: "\n")
            for addr in addresses {
                let item = NSMenuItem(title: "\(addr) (복사)", action: #selector(copyAddress(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = addr
                sub.addItem(item)
            }
        }
        addressesMenuItem.submenu = sub
        refreshPermissionStatus()
    }

    @objc private func copyPairingCode() {
        guard pairingCode.count == 6, Int(pairingCode) != nil else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(pairingCode, forType: .string)
    }

    @objc private func copyFirstAddress() {
        guard let first = addresses.first else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(first, forType: .string)
    }

    @objc private func copyAddress(_ sender: NSMenuItem) {
        guard let addr = sender.representedObject as? String else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(addr, forType: .string)
    }

    @objc private func reissueCode() {
        startServer()
    }

    @objc private func openInBrowser() {
        if let url = URL(string: "http://localhost:\(port)/") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func openAccessibilitySettings() {
        let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        _ = AXIsProcessTrustedWithOptions(opts)
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
        refreshPermissionStatus()
    }

    @objc private func requestAutomationPermission() {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            let status = self.automationPermissionStatus(askUser: true)
            DispatchQueue.main.async {
                if status != noErr {
                    if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation") {
                        NSWorkspace.shared.open(url)
                    }
                }
                self.refreshPermissionStatus()
            }
        }
    }

    @objc private func restartServer() {
        startServer()
    }

    @objc private func quitApp() {
        NSApp.terminate(nil)
    }
}

@main
enum DAWDeckApp {
    // NSApplication.delegate는 약한 참조라 정적 저장소에서 붙잡아 둔다.
    private static let delegate = AppDelegate()

    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        app.run()
    }
}
