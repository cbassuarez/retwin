import ARKit
import UIKit
import WebKit

/// The website in a web view, with ARKit's camera view behind it while the
/// page runs the camera. The app looks and behaves like the Home Screen app.
@MainActor
final class ShellController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let arView = ARSCNView(frame: .zero)
    private var webView: WKWebView!
    private lazy var bridge = XRBridge(arView: arView)
    private let signIn = SignIn()
    private var downloads: [ObjectIdentifier: URL] = [:]
    private var requested: URL?
    private var loaded = false
    private var notice: UIView?

    override func loadView() {
        let root = UIView()
        root.backgroundColor = UIColor(named: "LaunchBackground")
        arView.isHidden = true
        arView.automaticallyUpdatesLighting = false

        let config = WKWebViewConfiguration()
        // App-bound domains keep the site's service worker, so saved work opens offline.
        config.limitsNavigationsToAppBoundDomains = true
        config.allowsInlineMediaPlayback = true
        let info = "window.__retwinNative=Object.freeze({xr:\(ARWorldTrackingConfiguration.isSupported),clip:\(Shell.isClip),version:1})"
        config.userContentController.addUserScript(WKUserScript(source: info, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(bridge, name: "retwinXR")

        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        #if DEBUG
        web.isInspectable = true
        #endif
        webView = web
        bridge.webView = web
        bridge.allowed = { Self.isSite($0) }
        bridge.onActive = { [weak self] active in self?.showCamera(active) }

        for child in [arView, web] as [UIView] {
            child.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(child)
            NSLayoutConstraint.activate([
                child.leadingAnchor.constraint(equalTo: root.leadingAnchor),
                child.trailingAnchor.constraint(equalTo: root.trailingAnchor),
                child.topAnchor.constraint(equalTo: root.topAnchor),
                child.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            ])
        }
        view = root
    }

    func open(_ url: URL) {
        guard url != requested else { return }
        requested = url
        notice?.removeFromSuperview()
        notice = nil
        webView.load(URLRequest(url: url))
    }

    private static func isSite(_ origin: WKSecurityOrigin) -> Bool {
        origin.protocol == Shell.origin.scheme && origin.host.lowercased() == Shell.origin.host?.lowercased()
            && origin.port == (Shell.origin.port ?? 0)
    }

    /// While the camera runs, the page is see-through over ARKit's camera view.
    private func showCamera(_ active: Bool) {
        arView.isHidden = !active
        webView.isOpaque = !active
        webView.backgroundColor = active ? .clear : .systemBackground
        webView.scrollView.backgroundColor = active ? .clear : .systemBackground
        webView.underPageBackgroundColor = active ? .clear : nil
        webView.scrollView.isScrollEnabled = !active
    }

    // MARK: Navigation

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if action.shouldPerformDownload { return decisionHandler(.download) }
        switch Shell.route(url) {
        case .inside:
            decisionHandler(.allow)
        case .signIn:
            decisionHandler(.cancel)
            signIn.start(url, window: view.window) { [weak self] callback in
                if let callback { self?.webView.load(URLRequest(url: callback)) }
            }
        case .signOut(let next):
            decisionHandler(.cancel)
            if let next { webView.load(URLRequest(url: next)) }
        case .outside:
            decisionHandler(.cancel)
            if action.targetFrame?.isMainFrame ?? true { UIApplication.shared.open(url) }
        case .ignore:
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        // A new page cannot own the old camera session.
        bridge.stop()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let error = error as NSError
        // A navigation this app cancelled, or a download, is not a failure.
        if error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled { return }
        if error.domain == "WebKitErrorDomain" && error.code == 102 { return }
        if !loaded { showNotice() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        bridge.stop()
        webView.reload()
    }

    private func showNotice() {
        guard notice == nil else { return }
        let label = UILabel()
        label.text = String(localized: "Connect to the internet to open retwin.")
        label.textColor = .white
        label.font = .preferredFont(forTextStyle: .body)
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        label.textAlignment = .center
        let retry = UIButton(configuration: .filled(), primaryAction: UIAction(title: String(localized: "Try again")) { [weak self] _ in
            guard let self, let url = self.requested else { return }
            self.notice?.removeFromSuperview()
            self.notice = nil
            self.webView.load(URLRequest(url: url))
        })
        let stack = UIStackView(arrangedSubviews: [label, retry])
        stack.axis = .vertical
        stack.spacing = 16
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        let panel = UIView()
        panel.backgroundColor = UIColor(named: "LaunchBackground")
        panel.translatesAutoresizingMaskIntoConstraints = false
        panel.addSubview(stack)
        view.addSubview(panel)
        NSLayoutConstraint.activate([
            panel.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            panel.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            panel.topAnchor.constraint(equalTo: view.topAnchor),
            panel.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            stack.centerYAnchor.constraint(equalTo: panel.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: panel.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: panel.layoutMarginsGuide.trailingAnchor),
        ])
        notice = panel
    }

    // MARK: Windows and dialogs

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        switch Shell.route(url) {
        case .inside where url.scheme == "https" || url.scheme == "http": webView.load(action.request)
        case .outside: UIApplication.shared.open(url)
        default: break
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { _ in completionHandler() })
        present(alert)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "Cancel"), style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { _ in completionHandler(true) })
        present(alert)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        decisionHandler(Self.isSite(origin) ? .grant : .deny)
    }

    func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        decisionHandler(Self.isSite(origin) ? .grant : .deny)
    }

    private func present(_ controller: UIViewController) {
        var top: UIViewController = self
        while let next = top.presentedViewController { top = next }
        top.present(controller, animated: true)
    }

    // MARK: Downloads

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping @MainActor (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        guard (try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)) != nil else {
            return completionHandler(nil)
        }
        let name = (suggestedFilename as NSString).lastPathComponent
        let file = folder.appendingPathComponent(name.isEmpty || name == "." || name == ".." ? "retwin" : name)
        downloads[ObjectIdentifier(download)] = file
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        // Files leave through the share sheet: Save to Files, AirDrop or another app.
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = view
        share.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
        share.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        present(share)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = downloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
    }
}
