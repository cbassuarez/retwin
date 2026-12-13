import ARKit
import WebKit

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
    private var near: Float = 0.1
    private var far: Float = 1000
    private var changed: [UUID: ARPlaneAnchor] = [:]
    private var removed: Set<UUID> = []
    private var sent: [UUID: TimeInterval] = [:]
    /// Page anchor IDs and their ARKit anchors.
    private var anchors: [String: UUID] = [:]

    init(arView: ARSCNView) {
        self.arView = arView
        super.init()
        arView.session.delegate = self
    }

    // MARK: Page messages

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, allowed(message.frameInfo.securityOrigin),
              let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "start":
            start(planes: body["planes"] as? Bool ?? false)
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

    private func start(planes: Bool) {
        guard ARWorldTrackingConfiguration.isSupported else {
            send("__retwinXR.ended('unsupported')")
            return
        }
        sendPlanes = planes
        changed = [:]
        removed = []
        sent = [:]
        anchors = [:]
        hitTest = false
        busy = false
        // ARKit asks for camera access here. A refusal arrives as a session error.
        arView.session.run(Self.configuration(), options: [.resetTracking, .removeExistingAnchors])
        running = true
        UIApplication.shared.isIdleTimerDisabled = true
        onActive(true)
    }

    /// Stop the camera. The page has already ended its session, or is gone.
    func stop() {
        guard running else { return }
        running = false
        arView.session.pause()
        anchors = [:]
        UIApplication.shared.isIdleTimerDisabled = false
        onActive(false)
    }

    private static func configuration() -> ARWorldTrackingConfiguration {
        let config = ARWorldTrackingConfiguration()
        config.worldAlignment = .gravity
        // Hit tests use detected planes first. On LiDAR devices, ARKit also uses depth for both.
        config.planeDetection = [.horizontal, .vertical]
        return config
    }

    // MARK: Frames

    nonisolated func session(_ session: ARSession, didUpdate frame: ARFrame) {
        MainActor.assumeIsolated { deliver(frame) }
    }

    private func deliver(_ frame: ARFrame) {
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
        if hitTest { js += ",hit:" + (hit(from: view).map(Self.list) ?? "null") }
        if !anchors.isEmpty {
            let ids = Dictionary(uniqueKeysWithValues: anchors.map { ($0.value, $0.key) })
            let found = frame.anchors.compactMap { anchor in ids[anchor.identifier].map { "'\($0)':\(Self.list(anchor.transform))" } }
            js += ",anchors:{\(found.joined(separator: ","))}"
        }
        if sendPlanes { js += planeUpdate(at: frame.timestamp) }
        js += "})"
        busy = true
        webView.evaluateJavaScript(js) { [weak self] _, _ in
            self?.busy = false
        }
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
            stop()
            send("__retwinXR.ended('\(reason)')")
        }
    }

    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        MainActor.assumeIsolated {
            if running { send("__retwinXR.visibility('hidden')") }
        }
    }

    nonisolated func sessionInterruptionEnded(_ session: ARSession) {
        MainActor.assumeIsolated {
            guard running else { return }
            // Start tracking again. The page drops its placement and finds the floor again.
            changed = [:]
            removed = []
            sent = [:]
            anchors = [:]
            arView.session.run(Self.configuration(), options: [.resetTracking, .removeExistingAnchors])
            send("__retwinXR.reset();__retwinXR.visibility('visible')")
        }
    }

    // MARK: Values

    private func send(_ js: String) {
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
