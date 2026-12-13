import UIKit
import WebKit

final class ViewController: UIViewController, WKNavigationDelegate, WKDownloadDelegate {
    private let serverURLKey = "dawdeck_server_url"
    private let defaultPort = 8420

    private var webView: WKWebView!
    private var pendingDownloads: [ObjectIdentifier: URL] = [:]
    private var setupContainer: UIView!
    private var urlField: UITextField!
    private var statusLabel: UILabel!
    private var connectButton: UIButton!

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0x0e/255.0, green: 0x0f/255.0, blue: 0x12/255.0, alpha: 1)

        setupWebView()
        setupAddressOverlay()
        setupGestures()

        if let saved = UserDefaults.standard.string(forKey: serverURLKey),
           let url = URL(string: saved) {
            urlField.text = saved
            hideSetupOverlay()
            loadServer(url)
        } else {
            showSetupOverlay(message: "Mac에서 실행 중인 DAW Deck 주소를 입력하세요.")
        }
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        .lightContent
    }

    override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        if motion == .motionShake {
            showSetupOverlay(message: "서버 주소를 변경할 수 있습니다.")
        }
    }

    private func setupWebView() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true

        webView = WKWebView(frame: .zero, configuration: config)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = view.backgroundColor
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .automatic
        view.addSubview(webView)

        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
        ])
    }

    private func setupGestures() {
        let threeFingerTap = UITapGestureRecognizer(target: self, action: #selector(handleThreeFingerTap))
        threeFingerTap.numberOfTouchesRequired = 3
        threeFingerTap.numberOfTapsRequired = 1
        view.addGestureRecognizer(threeFingerTap)
    }

    @objc private func handleThreeFingerTap() {
        if setupContainer.isHidden {
            showSetupOverlay(message: "서버 주소를 변경할 수 있습니다.")
        } else {
            hideSetupOverlay()
        }
    }

    private func setupAddressOverlay() {
        setupContainer = UIView()
        setupContainer.translatesAutoresizingMaskIntoConstraints = false
        setupContainer.backgroundColor = UIColor(red: 0x16/255.0, green: 0x18/255.0, blue: 0x1d/255.0, alpha: 0.98)
        setupContainer.layer.cornerRadius = 16
        setupContainer.layer.borderWidth = 1
        setupContainer.layer.borderColor = UIColor.white.withAlphaComponent(0.12).cgColor
        view.addSubview(setupContainer)

        let titleLabel = UILabel()
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.text = "DAW Deck 서버 연결"
        titleLabel.textColor = .white
        titleLabel.font = .systemFont(ofSize: 20, weight: .bold)

        let hintLabel = UILabel()
        hintLabel.translatesAutoresizingMaskIntoConstraints = false
        hintLabel.text = "Mac 메뉴바의 DAW Deck 아이콘에서 확인한 주소를 입력하세요.\n(예: 192.168.0.10 또는 MacBook.local)\n사용 중 세 손가락 탭 또는 흔들기로 이 창을 다시 열 수 있습니다."
        hintLabel.textColor = UIColor(white: 0.72, alpha: 1)
        hintLabel.font = .systemFont(ofSize: 13)
        hintLabel.numberOfLines = 0

        urlField = UITextField()
        urlField.translatesAutoresizingMaskIntoConstraints = false
        urlField.placeholder = "http://192.168.0.10:8420"
        urlField.textColor = .white
        urlField.backgroundColor = UIColor(red: 0x0e/255.0, green: 0x0f/255.0, blue: 0x12/255.0, alpha: 1)
        urlField.layer.cornerRadius = 10
        urlField.layer.borderWidth = 1
        urlField.layer.borderColor = UIColor.white.withAlphaComponent(0.16).cgColor
        urlField.keyboardType = .URL
        urlField.autocapitalizationType = .none
        urlField.autocorrectionType = .no
        urlField.returnKeyType = .go
        urlField.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 44))
        urlField.leftViewMode = .always
        urlField.attributedPlaceholder = NSAttributedString(
            string: "http://192.168.0.10:8420",
            attributes: [.foregroundColor: UIColor(white: 0.45, alpha: 1)]
        )
        urlField.addTarget(self, action: #selector(connectTapped), for: .editingDidEndOnExit)

        statusLabel = UILabel()
        statusLabel.translatesAutoresizingMaskIntoConstraints = false
        statusLabel.textColor = UIColor(red: 0xf2/255.0, green: 0xa5/255.0, blue: 0x41/255.0, alpha: 1)
        statusLabel.font = .systemFont(ofSize: 13)
        statusLabel.numberOfLines = 0

        connectButton = UIButton(type: .system)
        connectButton.translatesAutoresizingMaskIntoConstraints = false
        connectButton.setTitle("연결하기", for: .normal)
        connectButton.setTitleColor(.black, for: .normal)
        connectButton.titleLabel?.font = .systemFont(ofSize: 16, weight: .semibold)
        connectButton.backgroundColor = UIColor(red: 0xf2/255.0, green: 0xa5/255.0, blue: 0x41/255.0, alpha: 1)
        connectButton.layer.cornerRadius = 10
        connectButton.addTarget(self, action: #selector(connectTapped), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [titleLabel, hintLabel, urlField, statusLabel, connectButton])
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.spacing = 12
        setupContainer.addSubview(stack)

        NSLayoutConstraint.activate([
            setupContainer.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            setupContainer.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            setupContainer.widthAnchor.constraint(lessThanOrEqualToConstant: 420),
            setupContainer.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 20),
            setupContainer.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -20),

            stack.topAnchor.constraint(equalTo: setupContainer.topAnchor, constant: 20),
            stack.bottomAnchor.constraint(equalTo: setupContainer.bottomAnchor, constant: -20),
            stack.leadingAnchor.constraint(equalTo: setupContainer.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: setupContainer.trailingAnchor, constant: -20),

            urlField.heightAnchor.constraint(equalToConstant: 44),
            connectButton.heightAnchor.constraint(equalToConstant: 46),
        ])
    }

    private func showSetupOverlay(message: String? = nil) {
        if let message { statusLabel.text = message }
        setupContainer.isHidden = false
    }

    private func hideSetupOverlay() {
        setupContainer.isHidden = true
        view.endEditing(true)
    }

    private func normalizeServerURL(_ raw: String) -> URL? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        if !s.contains("://") {
            s = "http://\(s)"
        }
        guard var comp = URLComponents(string: s), let host = comp.host, !host.isEmpty else {
            return nil
        }
        if comp.port == nil {
            comp.port = defaultPort
        }
        comp.path = "/"
        comp.query = nil
        comp.fragment = nil
        return comp.url
    }

    @objc private func connectTapped() {
        guard let url = normalizeServerURL(urlField.text ?? "") else {
            statusLabel.text = "올바른 주소를 입력하세요. (예: 192.168.0.10:8420)"
            return
        }
        urlField.text = url.absoluteString
        statusLabel.text = "연결 확인 중..."
        connectButton.isEnabled = false

        var statusURL = url
        statusURL.appendPathComponent("api/v1/status")
        var req = URLRequest(url: statusURL)
        req.timeoutInterval = 4.0

        URLSession.shared.dataTask(with: req) { [weak self] _, response, error in
            DispatchQueue.main.async {
                guard let self else { return }
                self.connectButton.isEnabled = true
                if let http = response as? HTTPURLResponse, http.statusCode == 200 {
                    UserDefaults.standard.set(url.absoluteString, forKey: self.serverURLKey)
                    self.hideSetupOverlay()
                    self.loadServer(url)
                } else {
                    let msg = error?.localizedDescription ?? "서버 응답 없음"
                    self.statusLabel.text = "연결 실패: \(msg)\nMac과 같은 Wi-Fi인지, DAW Deck이 켜져 있는지 확인하세요."
                }
            }
        }.resume()
    }

    private func loadServer(_ url: URL) {
        webView.load(URLRequest(url: url))
    }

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
            pendingDownloads[ObjectIdentifier(download)] = tempURL
            completionHandler(tempURL)
        } catch {
            completionHandler(nil)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let fileURL = pendingDownloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let tempDir = fileURL.deletingLastPathComponent()

        let activityVC = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
        activityVC.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: tempDir)
        }
        if let popover = activityVC.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        present(activityVC, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let fileURL = pendingDownloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showSetupOverlay(message: "서버에 연결할 수 없습니다: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showSetupOverlay(message: "페이지 로드 오류: \(error.localizedDescription)")
    }
}
