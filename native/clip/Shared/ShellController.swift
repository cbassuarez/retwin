import ARKit
import AVFoundation
import UIKit
import WebKit
import os

/// The website in a web view, with ARKit's camera view behind it while the
/// page runs the camera. The app looks and behaves like the Home Screen app.
@MainActor
final class ShellController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let arView = ARSCNView(frame: .zero)
    private var webView: WKWebView!
    private lazy var bridge = XRBridge(arView: arView)
    private let store = Store()
    private let signIn = SignIn()
    private var downloads: [ObjectIdentifier: URL] = [:]
    private var requested: URL?
    private var loaded = false
    private var notice: UIView?
    private var retry: UIButton?
    private static let log = Logger(subsystem: "app.retwin", category: "shell")

    override func loadView() {
        let root = UIView()
        root.backgroundColor = UIColor(named: "LaunchBackground")
        #if DEBUG
        if Shell.bare {
            arView.frame = root.bounds
            arView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            root.addSubview(arView)
            view = root
            return
        }
        #endif
        arView.isHidden = true
        arView.automaticallyUpdatesLighting = false

        let config = WKWebViewConfiguration()
        // App-bound domains keep the site's service worker, so saved work opens offline.
        config.limitsNavigationsToAppBoundDomains = true
        config.allowsInlineMediaPlayback = true
        // `store`: this build sells Pro through the App Store (Store.swift). Never in the App Clip.
        let info = "window.__retwinNative=Object.freeze({xr:\(ARWorldTrackingConfiguration.isSupported),clip:\(Shell.isClip),version:1,depth:\(XRBridge.hasDepth),store:\(!Shell.isClip)})"
        config.userContentController.addUserScript(WKUserScript(source: info, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(bridge, name: "retwinXR")
        if !Shell.isClip {
            config.userContentController.addScriptMessageHandler(store, contentWorld: .page, name: "retwinStore")
        }
        #if DEBUG
        config.userContentController.addUserScript(WKUserScript(source: PageLog.relay, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(PageLog(), name: "retwinLog")
        #endif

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
        if !Shell.isClip {
            store.webView = web
            store.allowed = { Self.isSite($0) }
            store.start()
        }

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

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        #if DEBUG
        if ProcessInfo.processInfo.environment["RETWIN_AR_PROBE"] == "capture" {
            _ = bridge
            captureProbe.start()
        } else if Shell.probe {
            arView.isHidden = false
            bridge.probe()
        }
        #endif
    }

    func open(_ url: URL) {
        guard url != requested else { return }
        requested = url
        hideNotice()
        webView.load(Self.request(url))
    }

    /// A page that does not answer for 20 seconds shows the notice again.
    private static func request(_ url: URL) -> URLRequest {
        URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 20)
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

    #if DEBUG
    /// A Debug build opens the development server (`npm run dev:phone`), which has its own
    /// certificate. HTTPS makes the page a secure context, and the phone link needs Web Crypto.
    func webView(_ webView: WKWebView, respondTo challenge: URLAuthenticationChallenge) async
        -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust, Shell.origin.scheme == "https",
              let host = Shell.origin.host?.lowercased(), host != Shell.site, space.host.lowercased() == host,
              space.port == (Shell.origin.port ?? 443), let trust = space.serverTrust
        else { return (.performDefaultHandling, nil) }
        return (.useCredential, URLCredential(trust: trust))
    }
    #endif

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        // A new page cannot own the old camera session.
        bridge.stop()
        hideNotice()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        #if DEBUG
        startCapture()
        #endif
    }

    #if DEBUG
    private let captureProbe = CaptureProbe()

    /// A Debug run with RETWIN_CAPTURE=1 saves the window to Documents/screen-N.png
    /// every 4 seconds, and logs what the page sees, so a run can be checked from the Mac.
    private var capture: Timer?
    private var shots = 0
    private func startCapture() {
        guard capture == nil, ProcessInfo.processInfo.environment["RETWIN_CAPTURE"] == "1" else { return }
        capture = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in self?.saveScreen() }
    }
    private func saveScreen() {
        guard let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        let image = UIGraphicsImageRenderer(bounds: view.bounds).image { _ in
            view.drawHierarchy(in: view.bounds, afterScreenUpdates: false)
        }
        let file = folder.appendingPathComponent("screen-\(shots % 15).png")
        try? image.pngData()?.write(to: file)
        let probe = """
        (() => { const d = document.createElement('div')
          d.style.cssText = 'position:fixed;top:0;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)'
          document.body.append(d); const s = getComputedStyle(d), safe = [s.paddingTop, s.paddingBottom]; d.remove()
          return JSON.stringify({ href: location.href, lang: navigator.languages, size: [innerWidth, innerHeight, devicePixelRatio, visualViewport?.scale],
            safe, dark: matchMedia('(prefers-color-scheme: dark)').matches, standalone: matchMedia('(display-mode: standalone)').matches,
            html: document.documentElement.className, ua: navigator.userAgent,
            dialogs: [...document.querySelectorAll('dialog[open]')].map(d => d.className), text: document.body.innerText.slice(0, 240),
            overlay: (() => { const o = document.querySelector('[data-native-xr-overlay]'); if (!o) return null
              const c = getComputedStyle(o), r = o.getBoundingClientRect(), top = o.querySelector('.rc-top')?.getBoundingClientRect()
              const at = (x, y) => { const e = document.elementFromPoint(x, y); return e ? e.tagName + '.' + [...e.classList].join('.') : null }
              const box = e => { const s = getComputedStyle(e); return [s.position, s.height, s.overflow, s.transform, s.clipPath, s.contain, s.display].join(' ') }
              return { cls: o.className, parent: o.parentElement?.tagName + '.' + o.parentElement?.className, rect: [r.top, r.bottom, r.height], top: top && [top.top, top.bottom],
                style: [c.position, c.top, c.bottom, c.height, c.transform, c.clipPath, c.overflow, c.contain, c.zIndex].join(' '),
                html: box(document.documentElement), body: box(document.body), scroll: [scrollY, document.scrollingElement?.scrollTop],
                vv: visualViewport && [visualViewport.offsetTop, visualViewport.height, visualViewport.pageTop, visualViewport.scale],
                vh: [innerHeight, document.documentElement.clientHeight, screen.height], hitTop: at(220, 30), hitMid: at(220, 480), hitBottom: at(220, 935) } })() }) })()
        """
        let shot = shots
        let scroll = webView.scrollView
        let native = "web \(webView.frame) offset \(scroll.contentOffset) inset \(scroll.contentInset) adjusted \(scroll.adjustedContentInset) size \(scroll.contentSize) zoom \(scroll.zoomScale) ar \(arView.frame) hidden \(arView.isHidden)"
        webView.evaluateJavaScript(probe) { value, error in
            Self.log.info("screen-\(shot % 15) #\(shot): \(native, privacy: .public) \((value as? String) ?? error.map { "\($0)" } ?? "", privacy: .public)")
        }
        shots += 1
    }
    #endif

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let error = error as NSError
        // A navigation this app cancelled, or a download, is not a failure.
        if error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled { return }
        if error.domain == "WebKitErrorDomain" && error.code == 102 { return }
        Self.log.error("Could not open \(webView.url?.absoluteString ?? self.requested?.absoluteString ?? "", privacy: .public): \(error.localizedDescription, privacy: .public)")
        if !loaded { showNotice() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        bridge.stop()
        webView.reload()
    }

    private func hideNotice() {
        notice?.removeFromSuperview()
        notice = nil
        retry = nil
    }

    /// The notice stays until a page arrives. Try again waits on it, not on a blank page.
    private func showNotice() {
        retry?.isEnabled = true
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
            self.retry?.isEnabled = false
            self.webView.load(Self.request(url))
        })
        self.retry = retry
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

#if DEBUG
/// Debug builds copy the page's errors and warnings to Xcode's console (category `page`).
@MainActor
private final class PageLog: NSObject, WKScriptMessageHandler {
    static let relay = """
    (() => {
      const text = v => { try {
        if (v && typeof v === 'object' && 'message' in v) return v.name + ': ' + v.message + (v.stack ? '\\n' + v.stack : '')
        return typeof v === 'object' ? JSON.stringify(v) : String(v)
      } catch { return String(v) } }
      const post = (kind, values) => { try { webkit.messageHandlers.retwinLog.postMessage(kind + ' ' + values.map(text).join(' ')) } catch {} }
      for (const kind of ['error', 'warn']) {
        const original = console[kind]
        console[kind] = (...values) => { post(kind, values); original.apply(console, values) }
      }
      // The camera's status and hint, as they change.
      const shown = {}
      new MutationObserver(() => {
        for (const name of ['rc-badge', 'rc-hint']) {
          const text = document.querySelector('.' + name)?.textContent?.trim()
          if (text && shown[name] !== text) { shown[name] = text; post('ui', [Math.round(performance.now()) + ' ' + name + ': ' + text]) }
        }
      }).observe(document, { subtree: true, childList: true, characterData: true })
      addEventListener('error', e => post('uncaught', [e.error ?? e.message]))
      addEventListener('unhandledrejection', e => post('rejection', [e.reason]))
    })()
    """
    private static let log = Logger(subsystem: "app.retwin", category: "page")

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if let text = message.body as? String { Self.log.error("\(text, privacy: .public)") }
    }
}
#endif

#if DEBUG
/// The back camera through AVFoundation alone, without ARKit (RETWIN_AR_PROBE=capture).
private final class CaptureProbe: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    private let session = AVCaptureSession()
    private var produced = false
    private static let log = Logger(subsystem: "app.retwin", category: "camera")

    func start() {
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
              let input = try? AVCaptureDeviceInput(device: device) else { return Self.log.error("Capture probe: no camera") }
        session.addInput(input)
        let output = AVCaptureVideoDataOutput()
        output.setSampleBufferDelegate(self, queue: DispatchQueue(label: "capture-probe"))
        session.addOutput(output)
        Self.log.info("Capture probe start")
        DispatchQueue.global(qos: .userInitiated).async { self.session.startRunning() }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard !produced else { return }
        produced = true
        Self.log.info("Capture probe produced its first frame")
    }
}
#endif
