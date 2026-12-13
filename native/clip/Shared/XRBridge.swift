import ARKit
import AVFoundation
import WebKit
import os

/// Runs ARKit for the page in the web view. src/lib/nativeXR.ts is the other
/// half: it presents these frames to the camera code as WebXR.
///
/// The page sends start, end, depth, hit, anchor and unanchor. Each ARKit frame
/// goes back as `__retwinXR.frame({ state, view, proj, hit, anchors, planes })`
/// after the page has finished the previous one. Matrices are column-major, in
/// meters, in ARKit's gravity-aligned world. Only the pose, hits, planes and
/// anchors cross over. Camera images stay on this side.
@MainActor
final class XRBridge: NSObject, ARSessionDelegate, WKScriptMessageHandler {
    weak var webView: WKWebView?
    let arView: ARSCNView
    var onActive: (Bool) -> Void = { _ in }
    /// Only the site may start the camera.
    var allowed: (WKSecurityOrigin) -> Bool = { _ in false }

    private var running = false
    private var busy = false
    private var hitTest = false
    private var sendPlanes = false
    private var sendDepth = false
    private var depthAt: TimeInterval = 0
    private var near: Float = 0.1
    private var far: Float = 1000
    private var changed: [UUID: ARPlaneAnchor] = [:]
    private var removed: Set<UUID> = []
    private var sent: [UUID: TimeInterval] = [:]
    /// Page anchor IDs and their ARKit anchors.
    private var anchors: [String: UUID] = [:]
    /// Each camera start logs its first frame, and the first frame the page refuses.
    private var reported = false
    private var produced = false
    #if DEBUG
    /// Once a second, how the camera reached the page (Debug builds).
    private var stats = Stats()
    private struct Stats {
        var arFrames = 0, sent = 0, hits = 0, depths = 0, maxGap = 0.0, maxTrip = 0.0
        var lastSent = 0.0, since = 0.0, up = [Float]()
        var height = [Float](), reach = [Float](), stillest = Float.infinity
    }
    /// Recent floor hits, to see how still the aim point gets over 0.3 s.
    private var aim: [(time: Double, at: SIMD3<Float>)] = []
    /// RETWIN_RECORD=1 writes every message to the page into Documents/frames.txt, to replay in a browser.
    private lazy var recording: FileHandle? = {
        guard ProcessInfo.processInfo.environment["RETWIN_RECORD"] == "1",
              let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
        let file = folder.appendingPathComponent("frames.txt")
        FileManager.default.createFile(atPath: file.path, contents: nil)
        return try? FileHandle(forWritingTo: file)
    }()
    private func keep(_ js: String) {
        guard let recording else { return }
        recording.write(Data("\(Int(CACurrentMediaTime() * 1000))\t\(js)\n".utf8))
    }
    private func record(hit: simd_float4x4?, eye: SIMD3<Float>) {
        let now = CACurrentMediaTime()
        if let hit {
            let at = SIMD3(hit.columns.3.x, hit.columns.3.y, hit.columns.3.z)
            stats.height.append(eye.y - at.y)
            stats.reach.append(simd_length(SIMD2(eye.x - at.x, eye.z - at.z)))
            aim.append((now, at))
            aim.removeAll { now - $0.time > 0.6 }
            if let earlier = aim.last(where: { now - $0.time >= 0.3 }) {
                stats.stillest = min(stats.stillest, simd_distance(earlier.at, at))
            }
        } else { aim.removeAll() }
        if stats.lastSent > 0 { stats.maxGap = max(stats.maxGap, now - stats.lastSent) }
        stats.lastSent = now
        stats.sent += 1
        if let hit { stats.hits += 1; stats.up.append(hit.columns.1.y) }
        guard now - stats.since >= 1 else { return }
        let planes = arView.session.currentFrame?.anchors.compactMap { $0 as? ARPlaneAnchor } ?? []
        let floors = planes.filter { $0.classification == .floor }.count
        let walls = planes.filter { $0.classification == .wall }.count
        let vertical = planes.filter { $0.alignment == .vertical }.count
        let up = stats.up.isEmpty ? "-" : String(format: "%.2f…%.2f", stats.up.min()!, stats.up.max()!)
        let range = { (v: [Float]) in v.isEmpty ? "-" : String(format: "%.2f…%.2f m", v.min()!, v.max()!) }
        let still = stats.stillest.isFinite ? String(format: "%.1f cm", stats.stillest * 100) : "-"
        Self.log.info("Camera second: ARKit \(self.stats.arFrames) frames, page \(self.stats.sent), longest gap \(Int(self.stats.maxGap * 1000)) ms, longest page frame \(Int(self.stats.maxTrip * 1000)) ms, depth maps \(self.stats.depths), hits \(self.stats.hits) up \(up, privacy: .public), planes \(planes.count) (\(vertical) vertical, floor \(floors), wall \(walls))")
        Self.log.info("Camera aim: above hit \(range(self.stats.height), privacy: .public), out to hit \(range(self.stats.reach), privacy: .public), stillest 0.3 s \(still, privacy: .public)")
        stats = Stats(lastSent: now, since: now)
    }
    #endif
    /// The page asked for the camera, and iOS is asking the person for access.
    private var asking = false
    /// Xcode's console shows each step of a camera start.
    private static let log = Logger(subsystem: "app.retwin", category: "camera")

    init(arView: ARSCNView) {
        self.arView = arView
        super.init()
        arView.session.delegate = self
        // ARKit does not say why it was interrupted. Its capture session does.
        NotificationCenter.default.addObserver(forName: AVCaptureSession.wasInterruptedNotification, object: nil, queue: .main) { note in
            let reason = (note.userInfo?[AVCaptureSessionInterruptionReasonKey] as? NSNumber)?.intValue ?? -1
            MainActor.assumeIsolated { Self.log.error("Camera capture interrupted: \(Self.interruption(reason), privacy: .public)") }
        }
        NotificationCenter.default.addObserver(forName: AVCaptureSession.runtimeErrorNotification, object: nil, queue: .main) { note in
            let error = note.userInfo?[AVCaptureSessionErrorKey] as? NSError
            MainActor.assumeIsolated {
                Self.log.error("Camera capture failed: \(error?.code ?? 0) \(error?.localizedDescription ?? "", privacy: .public)")
            }
        }
    }

    private static func interruption(_ reason: Int) -> String {
        switch AVCaptureSession.InterruptionReason(rawValue: reason) {
        case .videoDeviceNotAvailableInBackground: return "not available in the background"
        case .audioDeviceInUseByAnotherClient: return "audio in use by another client"
        case .videoDeviceInUseByAnotherClient: return "camera in use by another client"
        case .videoDeviceNotAvailableWithMultipleForegroundApps: return "not available with multiple foreground apps"
        case .videoDeviceNotAvailableDueToSystemPressure: return "system pressure"
        default: return "reason \(reason)"
        }
    }

    // MARK: Page messages

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        guard message.frameInfo.isMainFrame, allowed(message.frameInfo.securityOrigin) else {
            let origin = message.frameInfo.securityOrigin
            Self.log.error("Ignored \(type, privacy: .public) from \(origin.protocol, privacy: .public)://\(origin.host, privacy: .public):\(origin.port)")
            return
        }
        switch type {
        case "start":
            start(planes: body["planes"] as? Bool ?? false, depth: body["depth"] as? Bool ?? false)
        case "end":
            stop()
        case "depth":
            if let n = (body["near"] as? NSNumber)?.floatValue, let f = (body["far"] as? NSNumber)?.floatValue,
               n.isFinite, f.isFinite, n > 0, f > n {
                near = n
                far = f
            }
        case "hit":
            hitTest = body["on"] as? Bool ?? false
        case "anchor":
            guard running, let id = Self.pageID(body["id"]), anchors[id] == nil, anchors.count < 64,
                  let m = Self.matrix(body["m"]) else { return }
            let anchor = ARAnchor(name: "retwin", transform: m)
            anchors[id] = anchor.identifier
            arView.session.add(anchor: anchor)
        case "unanchor":
            guard let id = Self.pageID(body["id"]), let uuid = anchors.removeValue(forKey: id),
                  let anchor = arView.session.currentFrame?.anchors.first(where: { $0.identifier == uuid }) else { return }
            arView.session.remove(anchor: anchor)
        default:
            break
        }
    }

    /// LiDAR scene depth, for occlusion.
    static var hasDepth: Bool { ARWorldTrackingConfiguration.supportsFrameSemantics(.smoothedSceneDepth) }

    private func start(planes: Bool, depth: Bool = false) {
        guard ARWorldTrackingConfiguration.isSupported else {
            Self.log.error("World tracking is not supported on this device")
            send("__retwinXR.ended('unsupported')")
            return
        }
        // Reset now: the page sends hit and depth right after start, while iOS may still ask for access.
        sendPlanes = planes
        sendDepth = depth && Self.hasDepth
        depthAt = 0
        changed = [:]
        removed = []
        sent = [:]
        anchors = [:]
        hitTest = false
        busy = false
        reported = false
        produced = false
        Self.log.info("Camera start, planes: \(planes), depth: \(self.sendDepth)")
        // Ask for the camera before ARKit runs. A session that starts while iOS
        // waits for access, or without access, can stay interrupted with no frames.
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            run()
        case .notDetermined:
            Self.log.info("Asking for camera access")
            asking = true
            AVCaptureDevice.requestAccess(for: .video) { granted in
                Task { @MainActor [weak self] in
                    guard let self, self.asking else { return }
                    self.asking = false
                    Self.log.info("Camera access \(granted ? "granted" : "refused", privacy: .public)")
                    if granted { self.run() } else { self.send("__retwinXR.ended('camera')") }
                }
            }
        default:
            Self.log.error("Camera access is off for this app. Settings can turn it on.")
            send("__retwinXR.ended('camera')")
        }
    }

    private func run() {
        arView.session.run(Self.configuration(depth: sendDepth), options: [.resetTracking, .removeExistingAnchors])
        running = true
        UIApplication.shared.isIdleTimerDisabled = true
        onActive(true)
    }

    #if DEBUG
    /// Start ARKit without a page (Shell.probe).
    func probe() { start(planes: true, depth: true) }
    #endif

    /// Stop the camera. The page has already ended its session, or is gone.
    func stop() {
        asking = false
        guard running else { return }
        running = false
        Self.log.info("Camera stop")
        arView.session.pause()
        anchors = [:]
        UIApplication.shared.isIdleTimerDisabled = false
        onActive(false)
    }

    private static func configuration(depth: Bool) -> ARWorldTrackingConfiguration {
        let config = ARWorldTrackingConfiguration()
        config.worldAlignment = .gravity
        // Hit tests use detected planes first. On LiDAR devices, ARKit also uses depth for both.
        config.planeDetection = [.horizontal, .vertical]
        if depth { config.frameSemantics.insert(.smoothedSceneDepth) }
        return config
    }

    // MARK: Frames

    nonisolated func session(_ session: ARSession, didUpdate frame: ARFrame) {
        MainActor.assumeIsolated { deliver(frame) }
    }

    private func deliver(_ frame: ARFrame) {
        if running && !produced {
            produced = true
            Self.log.info("ARKit produced its first frame")
        }
        #if DEBUG
        if running { stats.arFrames += 1 }
        #endif
        guard running, !busy, let webView else { return }
        let size = webView.bounds.size
        guard size.width > 0, size.height > 0 else { return }
        let orientation = webView.window?.windowScene?.interfaceOrientation ?? .portrait
        let camera = frame.camera
        // The page draws over ARSCNView, which fills the same bounds with the same crop.
        let view = camera.viewMatrix(for: orientation).inverse
        let proj = camera.projectionMatrix(for: orientation, viewportSize: size, zNear: CGFloat(near), zFar: CGFloat(far))
        let state: String
        switch camera.trackingState {
        case .normal: state = "normal"
        case .limited: state = "limited"
        case .notAvailable: state = "none"
        }
        var js = "__retwinXR.frame({state:'\(state)',view:\(Self.list(view)),proj:\(Self.list(proj))"
        let found = hitTest ? hit(from: view) : nil
        if hitTest { js += ",hit:" + (found.map(Self.list) ?? "null") }
        #if DEBUG
        record(hit: found, eye: SIMD3(view.columns.3.x, view.columns.3.y, view.columns.3.z))
        let sentAt = CACurrentMediaTime()
        #endif
        if !anchors.isEmpty {
            let ids = Dictionary(uniqueKeysWithValues: anchors.map { ($0.value, $0.key) })
            let found = frame.anchors.compactMap { anchor in ids[anchor.identifier].map { "'\($0)':\(Self.list(anchor.transform))" } }
            js += ",anchors:{\(found.joined(separator: ","))}"
        }
        if sendPlanes { js += planeUpdate(at: frame.timestamp) }
        // About 20 depth maps a second is enough for occlusion and keeps each frame light.
        if sendDepth, frame.timestamp - depthAt >= 0.045, let depth = frame.smoothedSceneDepth ?? frame.sceneDepth,
           let map = Self.depthMap(depth) {
            depthAt = frame.timestamp
            // The page's normalized view coordinates to the depth map's (the camera image's).
            let t = frame.displayTransform(for: orientation, viewportSize: size).inverted()
            let m = [t.a, t.b, 0, 0, t.c, t.d, 0, 0, 0, 0, 1, 0, t.tx, t.ty, 0, 1].map { Self.number(Float($0)) }
            js += ",depth:{w:\(map.width),h:\(map.height),mm:'\(map.base64)',m:[\(m.joined(separator: ","))]}"
            #if DEBUG
            stats.depths += 1
            #endif
        }
        js += "})"
        #if DEBUG
        keep(js)
        #endif
        busy = true
        webView.evaluateJavaScript(js) { [weak self] _, error in
            guard let self else { return }
            self.busy = false
            #if DEBUG
            self.stats.maxTrip = max(self.stats.maxTrip, CACurrentMediaTime() - sentAt)
            #endif
            if !self.reported {
                self.reported = true
                if let error { Self.log.error("The page refused an ARKit frame: \(error.localizedDescription, privacy: .public)") }
                else { Self.log.info("First ARKit frame reached the page, tracking \(state, privacy: .public)") }
            }
        }
    }

    /// LiDAR depth at half size: the nearest confident value of each 2×2 block, as base64 of
    /// little-endian 16-bit millimeters, rows from the top. 0 is unknown.
    private static func depthMap(_ depth: ARDepthData) -> (width: Int, height: Int, base64: String)? {
        let map = depth.depthMap, confidence = depth.confidenceMap
        guard CVPixelBufferGetPixelFormatType(map) == kCVPixelFormatType_DepthFloat32 else { return nil }
        CVPixelBufferLockBaseAddress(map, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(map, .readOnly) }
        if let confidence { CVPixelBufferLockBaseAddress(confidence, .readOnly) }
        defer { if let confidence { CVPixelBufferUnlockBaseAddress(confidence, .readOnly) } }
        guard let values = CVPixelBufferGetBaseAddress(map) else { return nil }
        let sure = confidence.flatMap { CVPixelBufferGetBaseAddress($0) }
        let sureRow = confidence.map { CVPixelBufferGetBytesPerRow($0) } ?? 0
        let row = CVPixelBufferGetBytesPerRow(map)
        let width = CVPixelBufferGetWidth(map) / 2, height = CVPixelBufferGetHeight(map) / 2
        guard width > 0, height > 0 else { return nil }
        let medium = UInt8(ARConfidenceLevel.medium.rawValue)
        var out = [UInt16](repeating: 0, count: width * height)
        for y in 0..<height {
            for x in 0..<width {
                var nearest = Float.infinity
                for dy in 0..<2 {
                    for dx in 0..<2 {
                        let sx = x * 2 + dx, sy = y * 2 + dy
                        if let sure, sure.load(fromByteOffset: sy * sureRow + sx, as: UInt8.self) < medium { continue }
                        let d = values.load(fromByteOffset: sy * row + sx * 4, as: Float32.self)
                        if d.isFinite, d > 0 { nearest = min(nearest, d) }
                    }
                }
                if nearest.isFinite { out[y * width + x] = UInt16(min(nearest * 1000, 65535).rounded()) }
            }
        }
        let data = out.withUnsafeBufferPointer { Data(buffer: $0) }
        return (width, height, data.base64EncodedString())
    }

    /// The nearest surface along the camera axis, like a WebXR hit test from the viewer.
    private func hit(from view: simd_float4x4) -> simd_float4x4? {
        let origin = SIMD3(view.columns.3.x, view.columns.3.y, view.columns.3.z)
        let direction = -SIMD3(view.columns.2.x, view.columns.2.y, view.columns.2.z)
        for target in [ARRaycastQuery.Target.existingPlaneGeometry, .estimatedPlane] {
            let query = ARRaycastQuery(origin: origin, direction: direction, allowing: target, alignment: .any)
            if let result = arView.session.raycast(query).first { return result.worldTransform }
        }
        return nil
    }

    // MARK: Planes

    nonisolated func session(_ session: ARSession, didAdd anchors: [ARAnchor]) {
        MainActor.assumeIsolated { note(anchors) }
    }

    nonisolated func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) {
        MainActor.assumeIsolated { note(anchors) }
    }

    nonisolated func session(_ session: ARSession, didRemove anchors: [ARAnchor]) {
        MainActor.assumeIsolated {
            for anchor in anchors where anchor is ARPlaneAnchor {
                changed[anchor.identifier] = nil
                if sent.removeValue(forKey: anchor.identifier) != nil { removed.insert(anchor.identifier) }
            }
        }
    }

    private func note(_ list: [ARAnchor]) {
        guard running, sendPlanes else { return }
        for case let plane as ARPlaneAnchor in list { changed[plane.identifier] = plane }
    }

    /// Changed planes, each at most five times a second and 16 per frame.
    private func planeUpdate(at now: TimeInterval) -> String {
        let due = changed.filter { now - (sent[$0.key] ?? -.infinity) >= 0.2 }.prefix(16)
        var set: [String] = []
        for (id, plane) in due {
            changed[id] = nil
            let boundary = plane.geometry.boundaryVertices
            guard boundary.count >= 3, boundary.count <= 2048 else { continue }
            sent[id] = now
            let poly = boundary.map { "\(Self.number($0.x)),\(Self.number($0.z))" }.joined(separator: ",")
            let label = Self.label(plane).map { ",label:'\($0)'" } ?? ""
            set.append("{id:'\(id.uuidString)',m:\(Self.list(plane.transform)),poly:[\(poly)],vertical:\(plane.alignment == .vertical)\(label)}")
        }
        let gone = removed.map { "'\($0.uuidString)'" }
        removed = []
        if set.isEmpty && gone.isEmpty { return "" }
        return ",planes:{set:[\(set.joined(separator: ","))],removed:[\(gone.joined(separator: ","))]}"
    }

    /// WebXR semantic labels.
    private static func label(_ plane: ARPlaneAnchor) -> String? {
        switch plane.classification {
        case .wall: return "wall"
        case .floor: return "floor"
        case .ceiling: return "ceiling"
        case .table: return "table"
        case .seat: return "couch"
        case .window: return "window"
        case .door: return "door"
        default: return nil
        }
    }

    // MARK: Session state

    nonisolated func session(_ session: ARSession, didFailWithError error: Error) {
        MainActor.assumeIsolated {
            let reason = (error as? ARError)?.code == .cameraUnauthorized ? "camera" : "failed"
            Self.log.error("ARKit stopped: \(error.localizedDescription, privacy: .public)")
            stop()
            send("__retwinXR.ended('\(reason)')")
        }
    }

    nonisolated func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
        let state: String
        switch camera.trackingState {
        case .normal: state = "normal"
        case .notAvailable: state = "not available"
        case .limited(let reason):
            switch reason {
            case .initializing: state = "limited, initializing"
            case .excessiveMotion: state = "limited, excessive motion"
            case .insufficientFeatures: state = "limited, insufficient features"
            case .relocalizing: state = "limited, relocalizing"
            @unknown default: state = "limited"
            }
        }
        MainActor.assumeIsolated { Self.log.info("ARKit tracking: \(state, privacy: .public)") }
    }

    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        MainActor.assumeIsolated {
            Self.log.error("ARKit was interrupted")
            if running { send("__retwinXR.visibility('hidden')") }
        }
    }

    nonisolated func sessionInterruptionEnded(_ session: ARSession) {
        MainActor.assumeIsolated {
            Self.log.info("ARKit interruption ended")
            guard running else { return }
            // Start tracking again. The page drops its placement and finds the floor again.
            changed = [:]
            removed = []
            sent = [:]
            anchors = [:]
            arView.session.run(Self.configuration(depth: sendDepth), options: [.resetTracking, .removeExistingAnchors])
            send("__retwinXR.reset();__retwinXR.visibility('visible')")
        }
    }

    // MARK: Values

    private func send(_ js: String) {
        #if DEBUG
        keep(js)
        #endif
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    /// Page anchor IDs come from crypto.randomUUID.
    private static func pageID(_ value: Any?) -> String? {
        guard let id = value as? String, id.count <= 64,
              id.allSatisfy({ $0.isHexDigit || $0 == "-" }) else { return nil }
        return id
    }

    private static func matrix(_ value: Any?) -> simd_float4x4? {
        guard let list = value as? [NSNumber], list.count == 16 else { return nil }
        let v = list.map(\.floatValue)
        guard v.allSatisfy(\.isFinite) else { return nil }
        return simd_float4x4(columns: (
            SIMD4(v[0], v[1], v[2], v[3]), SIMD4(v[4], v[5], v[6], v[7]),
            SIMD4(v[8], v[9], v[10], v[11]), SIMD4(v[12], v[13], v[14], v[15])))
    }

    /// NaN is valid JavaScript, and the page rejects it.
    private static func number(_ value: Float) -> String { value.isFinite ? "\(value)" : "NaN" }

    private static func list(_ m: simd_float4x4) -> String {
        let columns = [m.columns.0, m.columns.1, m.columns.2, m.columns.3]
        return "[" + columns.flatMap { [$0.x, $0.y, $0.z, $0.w] }.map(number).joined(separator: ",") + "]"
    }
}
