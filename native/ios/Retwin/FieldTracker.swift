import ARKit
import AVFoundation
import RealityKit
import SwiftUI

private extension SIMD4<Float> {
    var xyz: XYZ { XYZ(x, y, z) }
    var xz: XZ { XZ(x, z) }
}

private extension FloorObservation {
    var hit: FloorAim.Hit {
        .init(plane: id, position: XYZ(placement.center.x,placement.floorY,placement.center.y))
    }
}

private extension ARPlaneAnchor {
    var unclassified: Bool {
        if case .none = classification { return true }
        return false
    }
}

// Serialize JavaScriptCore calls away from the camera delegate.
private actor Solver {
    private var bridge: Registration?
    func engine() throws -> Registration {
        if let bridge { return bridge }
        let loaded = try Registration()
        bridge = loaded
        return loaded
    }
    func open(_ url: URL) throws -> Plan { try Plan.open(url, engine: engine()) }
    func recommend(_ plan: Plan, _ walls: [Wall]) throws -> Match { try engine().propose(plan, walls: walls) }
    func report(_ plan: Plan, _ record: FieldRecord) throws -> Data { try engine().report(plan, record) }
}

// The share sheet needs a file URL with the complete handoff suffix. Keep the
// file protected and delete only this app-created copy when sharing finishes.
final class ReportFile: Identifiable {
    let url: URL
    init(_ data: Data) throws {
        url = FileManager.default.temporaryDirectory.appendingPathComponent("Retwin-\(UUID().uuidString).report.retwin.json")
        try data.write(to: url, options: [.atomic, .completeFileProtection])
    }
    deinit { try? FileManager.default.removeItem(at: url) }
}

@MainActor
final class FieldTracker: NSObject, ObservableObject, @preconcurrency ARSessionDelegate {
    @Published private(set) var plan: Plan?
    @Published private(set) var view: ARView?
    @Published private(set) var opening = false
    @Published private(set) var importFailed = false
    @Published private(set) var status = "Open a plan to begin."
    @Published private(set) var diagnostics = ""
    @Published private(set) var matchNote = ""
    @Published private(set) var span: Float?
    @Published private(set) var canSetPoint = false
    @Published private(set) var hasCenter = false
    @Published private(set) var measured: MeasuredMarks?
    @Published private(set) var captures = [FloorAim.Hit]()
    var nextMark: String { captures.count.isMultiple(of: 2) ? "A" : "B" }
    @Published private(set) var proposed: Placement?
    @Published private(set) var approved = false
    @Published private(set) var guidesReady = false { didSet { refreshCheckpoints() } }
    @Published private(set) var requiresRescan = false
    @Published var independentlyChecked = false
    @Published private(set) var record: FieldRecord?
    @Published private(set) var selection: Plan.Point? { didSet { refreshCheckpoints() } }
    @Published private(set) var exporting = false
    @Published var reportFile: ReportFile?
    @Published private(set) var separateRoom = true
    @Published var error: String?
    @Published var degrees: Float = 0 { didSet { reposition() } }
    @Published private(set) var offset = XZ.zero { didSet { reposition() } }
    let supported = ARWorldTrackingConfiguration.isSupported
    let depth = ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth)

    private let solver = Solver()
    private var anchor: ARAnchor?
    private var basis = matrix_identity_float4x4
    private var aim = FloorAim()
    private var planeID: UUID?
    private var tip: ARAnchor?
    private var baseline: FloorBaseline?
    private var root: AnchorEntity?
    private var guides: ModelEntity?
    private var checkpoints: ModelEntity?
    private var marker: Entity?
    private var matchCount = 0
    private var tracks: [UUID: WallTrack] = [:]
    private var evidence: ProposalEvidence?
    private var anchorRequested: TimeInterval = 0
    private var frames = FrameEvidence()
    private var watchdog: Task<Void, Never>?
    private var tracking = false
    private var matching = false
    private var generation = 0
    private var lastFrame = 0.0, lastSolve = 0.0

    func open(_ url: URL, replacing: UUID? = nil) async {
        guard !opening, !exporting, reportFile == nil, record?.id == replacing else { return }
        stop()
        opening = true
        defer { opening = false }
        do {
            plan = try await solver.open(url)
            importFailed = false
            record = nil
            status = "Check the plan dimensions before placing it."
        } catch {
            importFailed = true
            status = "Import failed. The previous plan is shown for review only. Open a valid plan to restart."
            self.error = error.localizedDescription
        }
    }

    private func refreshCheckpoints() {
        checkpoints?.isEnabled = guidesReady && selection == nil
    }

    func start() async {
        guard supported, let plan, !opening, !importFailed, view == nil else { return }
        let token = generation
        guard await AVCaptureDevice.requestAccess(for: .video) else {
            error = "Allow camera access for Retwin Field in Settings."
            return
        }
        guard generation == token, view == nil, !opening, self.plan?.binding == plan.binding,
              UIApplication.shared.applicationState == .active else { return }
        var mesh = MeshDescriptor(name: "Layout")
        mesh.positions = MeshBuffers.Positions(plan.vertices)
        mesh.primitives = .triangles(plan.triangles)
        mesh.materials = .perFace(plan.materials)
        do {
            let tape = UnlitMaterial(color: .systemBlue)
            let guide = UnlitMaterial(color: .white)
            guides = ModelEntity(mesh: try MeshResource.generate(from: [mesh]), materials: [tape, guide])
            let spots = CheckpointMesh(plan.lanes.first?.baseline?.spots ?? [])
            if !spots.vertices.isEmpty {
                var outline = MeshDescriptor(name: "Independent checks")
                outline.positions = MeshBuffers.Positions(spots.vertices)
                outline.primitives = .triangles(spots.triangles)
                let amber = UnlitMaterial(color: UIColor(red: 1, green: 0.71, blue: 0.04, alpha: 1))
                let entity = ModelEntity(mesh: try MeshResource.generate(from: [outline]), materials: [amber])
                entity.isEnabled = false
                guides?.addChild(entity)
                checkpoints = entity
            }
        } catch {
            self.error = "Unable to draw this plan. Reduce the number of points and export it again."
            return
        }
        let camera = ARView(frame: .zero, cameraMode: .ar, automaticallyConfigureSession: false)
        let config = ARWorldTrackingConfiguration()
        config.worldAlignment = .gravity
        config.planeDetection = [.horizontal, .vertical]
        if depth { config.frameSemantics.insert(.sceneDepth) }
        camera.session.delegateQueue = .main
        camera.session.delegate = self
        status = "Move slowly to find the floor."
        view = camera
        camera.session.run(config, options: [.resetTracking, .removeExistingAnchors])
        watchdog = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(75))
                guard !Task.isCancelled, let self else { return }
                if self.frames.expired(now: CACurrentMediaTime()) {
                    self.withdraw("Camera stalled. Wait for fresh tracking.")
                }
            }
        }
    }

    func stop() {
        watchdog?.cancel()
        watchdog = nil
        view?.session.delegate = nil
        reset()
        view?.session.pause()
        checkpoints = nil
        guides = nil
        view = nil
        diagnostics = ""
        if !importFailed { status = "Camera stopped. Scan the room again to place this plan." }
    }

    func rescan() {
        reset(keepRoomChoice: true)
        if let session = view?.session, let configuration = session.configuration {
            session.run(configuration, options: [.resetTracking, .removeExistingAnchors])
        }
    }

    private func reset(keepRoomChoice: Bool = false) {
        clearPlacement()
        tracking = false
        frames = FrameEvidence()
        requiresRescan = false
        if !keepRoomChoice {
            separateRoom = true
            measured = nil
        }
        tracks.removeAll()
        lastFrame = 0
        lastSolve = 0
        status = "Move slowly and point at the floor."
    }

    private func clearPlacement() {
        generation += 1
        matching = false
        guides?.isEnabled = false
        guidesReady = false
        independentlyChecked = false
        evidence = nil
        clearPoint()
        matchCount = 0
        guides?.removeFromParent()
        root?.removeFromParent()
        if let anchor { view?.session.remove(anchor: anchor) }
        if let tip { view?.session.remove(anchor: tip) }
        anchor = nil
        tip = nil
        baseline = nil
        planeID = nil
        aim = FloorAim()
        hasCenter = false
        captures.removeAll()
        span = nil
        canSetPoint = false
        root = nil
        proposed = nil
        approved = false
        matchNote = ""
        degrees = 0
        offset = .zero
    }

    func changeRoomMode() {
        guard !requiresRescan else { return }
        clearPlacement()
        measured = nil
        separateRoom.toggle()
        status = separateRoom ? "Aim at the center of your new layout." : "Move past wall corners, then look at the floor."
    }

    func toggleMarks() {
        guard !requiresRescan, separateRoom, proposed == nil, let marks = plan?.measuredMarks else { return }
        clearPlacement()
        measured = measured == nil ? marks : nil
        status = measured == nil ? "Aim at the center of your layout." : "Measure the two marks on the floor."
    }

    func restartCenter() {
        guard !requiresRescan else { return }
        clearPlacement()
        status = measured == nil ? "Aim at the center of your new layout." : "Aim at mark A."
    }

    private func origin(_ frame: ARFrame) -> simd_float4x4? {
        guard let anchor else { return nil }
        return frame.anchors.first { $0.identifier == anchor.identifier }?.transform
    }

    private func centerStillHeld(_ frame: ARFrame, _ plan: Plan) -> Bool {
        guard let evidence, supports(evidence, frame, plan), let anchor else { return false }
        guard let current = origin(frame) else { return CACurrentMediaTime() - anchorRequested < 1 }
        let limit = min(plan.driftLimit, measured?.limit ?? plan.driftLimit)
        return simd_distance(current.columns.3,anchor.transform.columns.3) <= limit
    }

    /// Monitor both pins while walking back to A and B and after the fit.
    /// The guide may extend a full plan length beyond the first mark.
    private func pairHeld(_ frame: ARFrame, _ plan: Plan) -> Bool {
        guard let baseline else { return true }
        guard let center = origin(frame), let tip,
              let end = frame.anchors.first(where: { $0.identifier == tip.identifier }) else {
            if guidesReady || CACurrentMediaTime() - anchorRequested > 1 {
                withdraw("A placement anchor was lost.")
            }
            return false
        }
        var radius = simd_length(plan.size) / 2 + simd_length(offset)
        if let measured {
            guard captures.count >= 2,
                  simd_distance(center.columns.3.xyz,captures[0].position) <= min(plan.driftLimit,measured.limit),
                  simd_distance(end.transform.columns.3.xyz,captures[1].position) <= min(plan.driftLimit,measured.limit) else {
                withdraw("One of the two marks moved.")
                return false
            }
            radius += simd_distance(plan.center,measured.a.xz)
        }
        guard baseline.holds(center: center, tip: end.transform, radius: radius) else {
            withdraw("The direction or span changed.")
            return false
        }
        return true
    }

    func setPoint() {
        guard !requiresRescan, separateRoom, !approved, proposed == nil, canSetPoint, let view, let guides, let plan,
              let frame = currentFrame(), let floor = floorUnderCrosshair(view,frame),
              let hit = aim.confirmed(by: floor.hit, at: frame.timestamp) else {
            canSetPoint = false
            status = "Hold the crosshair still and try again."
            return
        }
        aim = FloorAim()
        canSetPoint = false
        let source = ProposalEvidence(binding: plan.binding, floor: floor, walls: [:], requestedAt: CACurrentMediaTime())
        guard supports(source, frame, plan) else {
            status = "Floor evidence changed. Aim at a clear area of floor."
            return
        }
        if let issue = measured?.issue(after: captures, adding: hit) {
            status = issue
            return
        }
        if !hasCenter {
            evidence = source
            anchorRequested = CACurrentMediaTime()
            let pin = ARAnchor(transform: FloorBaseline.pin(hit.position))
            let root = AnchorEntity(anchor: pin)
            if measured != nil {
                // Leave the physical mark visible for the return sighting.
                captures.append(hit)
            } else {
                let dot = ModelEntity(mesh: .generateSphere(radius: 0.012), materials: [UnlitMaterial(color: .white)])
                root.addChild(dot)
                marker = dot
            }
            view.session.add(anchor: pin)
            view.scene.addAnchor(root)
            anchor = pin
            self.root = root
            planeID = hit.plane
            hasCenter = true
            status = measured == nil ? "Move toward the right side of your plan." : "Aim at B."
            return
        }
        guard let root, let planeID, let current = origin(frame), centerStillHeld(frame, plan) else {
            withdraw("The first point moved.")
            return
        }
        let placement: Placement
        let note: String
        if let measured, captures.count >= 2 {
            guard pairHeld(frame, plan) else { return }
            captures.append(hit)
            span = nil
            if captures.count == 3 {
                status = "Return to B for the final check."
                return
            }
            guard let fit = measured.fit(captures, planCenter: plan.center) else {
                withdraw("The two measurements disagree.")
                return
            }
            placement = fit.placement
            note = String(format: "A–B vs plan (max) %.1f mm · Return gap (max) %.1f mm · Scale 1:1",
                          fit.worstSpanError * 1000, fit.closure * 1000)
        } else {
            guard let line = FloorBaseline(center: current, plane: planeID, direction: hit, measured: measured) else {
                status = "Check the same floor and the distance between points."
                return
            }
            clearPoint()
            baseline = line
            let end = ARAnchor(transform: FloorBaseline.pin(hit.position))
            tip = end
            anchorRequested = CACurrentMediaTime()
            view.session.add(anchor: end)
            if measured != nil {
                captures.append(hit)
                span = nil
                status = "Return to A and aim at the physical mark again."
                return
            }
            placement = line.placement
            note = String(format: "Direction span %.2f m · Scale 1:1", line.span)
        }
        basis = current
        evidence = source
        guides.isEnabled = false
        guides.transform = Transform(matrix: basis.inverse * placement.matrix(planCenter: plan.center))
        root.addChild(guides)
        proposed = placement
        matchNote = floor.classified ? note : "Unclassified surface. Check this is the floor. " + note
        status = "Check the direction and placement against independent marks."
    }

    private func preview(_ placement: Placement, source: ProposalEvidence, matches: Int = 0, note: String) {
        guard let view, let guides, let plan, let frame = currentFrame(),
              source.validResult(for: plan.binding, now: CACurrentMediaTime()),
              supports(source, frame, plan) else {
            if proposed != nil { withdraw("The new location could not be confirmed.") }
            else { matchNote = "The reference changed. Check the floor and scan the corners again." }
            return
        }
        clearPlacement()
        evidence = source
        anchorRequested = CACurrentMediaTime()
        let pin = ARAnchor(transform: placement.matrix(planCenter: plan.center))
        let root = AnchorEntity(anchor: pin)
        guides.transform = .identity
        root.addChild(guides)
        view.session.add(anchor: pin)
        view.scene.addAnchor(root)
        anchor = pin
        self.root = root
        basis = pin.transform
        proposed = placement
        matchCount = matches
        matchNote = source.floor.classified ? note : "Unclassified surface. Check this is the floor. " + note
        status = "Review the position against independent marks."
    }

    func move(_ change: XZ) {
        guard !approved else { return }
        offset += change
    }

    private var adjusted: Placement? {
        guard let proposed else { return nil }
        return Placement(center: proposed.center + Placement.rotate(offset, by: proposed.angle),
                         angle: proposed.angle + degrees * .pi / 180, floorY: proposed.floorY)
    }

    private func reposition() {
        guard !approved, let pose = adjusted, let plan, anchor != nil else { return }
        independentlyChecked = false
        if matchCount > 0 || measured != nil { matchNote = "Adjusted manually. Check position and heading again." }
        matchCount = 0
        guides?.transform = Transform(matrix: basis.inverse * pose.matrix(planCenter: plan.center))
    }

    func approve(replacing: UUID? = nil) {
        guard !approved, record?.id == replacing, !exporting, reportFile == nil,
              independentlyChecked, guidesReady, let frame = currentFrame(),
              checkPlacement(frame), let pose = adjusted, let plan else { return }
        record = FieldRecord(placement: pose, plan: plan, matches: matchCount)
        approved = true
        matchNote = ""
        status = "Position held. Tap a floor corner to record a miss."
    }

    func clearPoint() {
        marker?.removeFromParent()
        marker = nil
        selection = nil
        if approved { status = "Position held. Tap a floor corner to record a miss." }
    }

    func pick(_ screen: CGPoint) {
        guard approved, let frame = currentFrame(), checkPlacement(frame), let view, let plan,
              record?.belongs(to: plan) == true, let guides, let ray = view.ray(through: screen) else { return }
        clearPoint()
        let local = guides.transformMatrix(relativeTo: nil).inverse
        let camera = local * SIMD4(ray.origin, 1), direction = local * SIMD4(ray.direction, 0)
        guard direction.y < -0.01, camera.y > 0 else { return }
        let hit = camera.xz - direction.xz * (camera.y / direction.y)
        guard let point = plan.nearestPoint(to: hit, within: 0.3) else {
            status = "Move closer and tap a corner or the end of a floor line."
            return
        }
        let center = XYZ(point.position.x, 0, point.position.y)
        guard let pixel = view.project(guides.convert(position: center, to: nil)),
              hypot(pixel.x - screen.x, pixel.y - screen.y) <= 48 else { return }
        // An open marker leaves the actual target visible.
        let target = Entity()
        let ink = UnlitMaterial(color: .systemOrange)
        let mesh = MeshResource.generateSphere(radius: 0.008)
        for d in [XYZ(1,0,0), XYZ(-1,0,0), XYZ(0,0,1), XYZ(0,0,-1)] {
            let dot = ModelEntity(mesh: mesh, materials: [ink])
            dot.position = 0.04 * d
            target.addChild(dot)
        }
        target.position = center
        guides.addChild(target)
        marker = target
        selection = point
        status = "Measure from the marked point to an independent reference."
    }

    func recordMiss(_ text: String, at point: Plan.Point) {
        guard approved, let frame = currentFrame(), checkPlacement(frame),
              let selection, point == selection, let plan, record?.belongs(to: plan) == true else { return }
        guard let miss = Double(text.replacingOccurrences(of: ",", with: ".")),
              miss.isFinite, (0...1_000_000).contains(miss) else {
            error = "Enter a distance in millimetres, including zero."
            return
        }
        do {
            try record?.record(selection, miss: miss)
            // Freeze the complete record before removing the pose. Withdrawal
            // clears selection, anchors and approval, but preserves the report.
            if let reason = record?.stopReason {
                withdraw(reason)
                return
            }
            clearPoint()
            status = "Miss recorded. Tap another floor point or share the report."
        } catch { self.error = "This report already contains 500 points. Share it before starting another." }
    }

    func share() async {
        guard !opening, !exporting, reportFile == nil, selection == nil, let plan, let record,
              record.belongs(to: plan) else { return }
        exporting = true
        defer { exporting = false }
        do {
            let bytes = try await solver.report(plan, record)
            guard record.stillCurrent(self.record, plan: self.plan), selection == nil else {
                error = "The record changed. Review it and share again."
                return
            }
            reportFile = try ReportFile(bytes)
        }
        catch { self.error = error.localizedDescription }
    }

    private func withdraw(_ reason: String) {
        guard !requiresRescan else { return }
        let hadPosition = proposed != nil || matching || hasCenter
        reset(keepRoomChoice: true)
        requiresRescan = hadPosition
        status = hadPosition ? reason + " Tap Rescan to start over." : reason
        diagnostics = "Guides hidden"
    }

    private func currentFrame() -> ARFrame? {
        guard tracking, let frame = view?.session.currentFrame,
              case .normal = frame.camera.trackingState,
              frames.current(now: CACurrentMediaTime(), newest: frame.timestamp) else {
            if tracking { withdraw("Camera tracking changed. Find the floor again.") }
            return nil
        }
        return frame
    }

    private func floorUnderCrosshair(_ view: ARView, _ frame: ARFrame) -> FloorObservation? {
        let ray = view.raycast(from: CGPoint(x: view.bounds.midX, y: view.bounds.midY),
                               allowing: .existingPlaneGeometry, alignment: .horizontal)
        // Never select a hidden floor behind a closer tabletop or platform.
        guard let hit = ray.first, let plane = hit.anchor as? ARPlaneAnchor else { return nil }
        let point = hit.worldTransform.columns.3, camera = frame.camera.transform
        let plausible = plane.unclassified && plane.planeExtent.width * plane.planeExtent.height >= 1
        let height = camera.columns.3.y - point.y
        let range = simd_distance(camera.columns.3.xyz,point.xyz)
        guard plane.classification == .floor || plausible, range <= 4.5,
              height > (plausible ? 0.7 : 0.35), height >= 0.35 * range else { return nil }
        // Heading comes from the two floor pins or the shared wall match.
        // A camera pointing straight down still gives a useful position.
        let pose = Placement(center: point.xz, angle: 0, floorY: point.y)
        return FloorObservation(id: plane.identifier, placement: pose, classified: !plausible)
    }

    private func supports(_ source: ProposalEvidence, _ frame: ARFrame, _ plan: Plan) -> Bool {
        guard source.binding == plan.binding else { return false }
        var floor: ARPlaneAnchor?, knownFloors = [Float](), supportedWalls = 0
        for case let plane as ARPlaneAnchor in frame.anchors {
            if plane.identifier == source.floor.id { floor = plane }
            if plane.classification == .floor {
                knownFloors.append((plane.transform * SIMD4(plane.center,1)).y)
            }
            if source.walls[plane.identifier] != nil {
                let center = (plane.transform * SIMD4(plane.center, 1)).xz
                guard plane.alignment == .vertical, plane.classification == .wall || plane.unclassified,
                      source.supportsWall(plane.identifier, normal: plane.transform.columns.1.xz,
                                          center: center, limit: plan.driftLimit) else { return false }
                supportedWalls += 1
            }
        }
        guard supportedWalls == source.walls.count, let floor, floor.alignment == .horizontal,
              floor.classification == .floor || floor.unclassified else { return false }
        return source.floor.agrees(id: floor.identifier, height: (floor.transform * SIMD4(floor.center,1)).y,
                                   classified: floor.classification == .floor, knownFloors: knownFloors, limit: plan.driftLimit)
    }

    /// Compare the live RealityKit transform with the intended placement, both
    /// during the walk and synchronously before accepting any operator input.
    private func checkPlacement(_ frame: ARFrame) -> Bool {
        guard let source = evidence, let plan, let pose = adjusted, let guides,
              supports(source, frame, plan) else {
            withdraw("Floor or wall evidence changed. Scan again.")
            return false
        }
        guard root?.isAnchored == true, frame.anchors.contains(where: { $0.identifier == anchor?.identifier }) else {
            if guidesReady || CACurrentMediaTime() - anchorRequested > 1 {
                withdraw("The placement anchor was lost. Scan again.")
            }
            return false
        }
        guard pairHeld(frame, plan) else { return false }
        guard plan.agrees(rendered: guides.transformMatrix(relativeTo: nil), with: pose) else {
            withdraw("The displayed position moved. Establish a fresh placement.")
            return false
        }
        if !guidesReady {
            guides.isEnabled = true
            guidesReady = true
        }
        return true
    }

    func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
        guard session === view?.session else { return }
        if case .normal = camera.trackingState { return }
        withdraw("Tracking interrupted. Find the floor and check placement again.")
    }

    nonisolated func sessionShouldAttemptRelocalization(_ session: ARSession) -> Bool { false }

    func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) {
        guard session === view?.session, tracking, proposed == nil,
              let camera = currentFrame()?.camera.transform.columns.3 else { return }
        for case let wall as ARPlaneAnchor in anchors where wall.alignment == .vertical {
            let id = wall.identifier
            guard wall.classification == .wall || wall.unclassified else {
                tracks[id] = nil
                continue
            }
            let matrix = wall.transform
            let middle = matrix * SIMD4(wall.center, 1)
            let normal = matrix.columns.1.xyz
            let direction = simd_normalize(XZ(-normal.z, normal.x))
            let ends = wall.geometry.boundaryVertices.map { point in
                simd_dot((matrix * SIMD4(point, 1)).xz - middle.xz, direction)
            }
            let delta = camera.xyz - middle.xyz
            let range = simd_length(delta)
            guard let low = ends.min(), let high = ends.max(), range > 0 else { continue }
            let incidence = min(1, abs(simd_dot(normal, delta)) / range)
            tracks[id, default: WallTrack()].add(.init(observer: camera.xz, a: middle.xz + low * direction,
                b: middle.xz + high * direction, range: range, incidence: incidence))
        }
    }

    func session(_ session: ARSession, didRemove anchors: [ARAnchor]) {
        guard session === view?.session else { return }
        for removed in anchors {
            tracks[removed.identifier] = nil
            if removed.identifier == anchor?.identifier || removed.identifier == tip?.identifier ||
                removed.identifier == evidence?.floor.id ||
                evidence?.walls[removed.identifier] != nil {
                withdraw("The placement was lost. Scan again.")
            }
        }
    }

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard !requiresRescan, let view, session === view.session else { return }
        let now = CACurrentMediaTime()
        guard case .normal = frame.camera.trackingState, let current = session.currentFrame,
              case .normal = current.camera.trackingState else {
            if tracking || diagnostics != "Guides hidden" { withdraw("Tracking limited. Move slowly in good light.") }
            return
        }
        switch frames.receive(captured: frame.timestamp, newest: current.timestamp, now: now, normal: true) {
        case .settling: return
        case .lost: withdraw("Camera timing changed. Find the floor again."); return
        case .ready: break
        }
        tracking = true
        if proposed != nil && !checkPlacement(current) { return }
        guard !view.bounds.isEmpty else { return }
        if separateRoom && proposed == nil {
            if hasCenter, let plan {
                guard centerStillHeld(current,plan) else {
                    withdraw("The first point moved.")
                    return
                }
                guard pairHeld(current,plan) else { return }
            }
            let hit = floorUnderCrosshair(view,current).flatMap { floor -> FloorAim.Hit? in
                guard let plan else { return nil }
                let source = ProposalEvidence(binding: plan.binding, floor: floor, walls: [:], requestedAt: now)
                return supports(source, current, plan) ? floor.hit : nil
            }
            if hasCenter, frame.timestamp - lastFrame > 0.20 {
                if let hit, planeID == hit.plane, let center = origin(current) {
                    if captures.count >= 2 {
                        span = simd_distance(hit.position,captures[captures.count - 2].position)
                    } else {
                        span = simd_distance(hit.xz,center.columns.3.xz)
                    }
                } else { span = nil }
            }
            aim.add(hit, at: current.timestamp)
            var ready = false
            let instruction: String
            if hit == nil {
                instruction = "Point down at a clear floor and move closer."
            } else if let planeID, planeID != hit?.plane {
                instruction = "Return to the same floor or start again."
            } else if let measured {
                if let stable = aim.stable {
                    if let issue = measured.issue(after: captures, adding: stable) {
                        instruction = issue
                    } else if captures.count == 1 && origin(current).flatMap({
                        FloorBaseline(center: $0, plane: stable.plane, direction: stable, measured: measured)
                    }) == nil {
                        instruction = "Check the distance from A to B."
                    } else {
                        ready = true
                        instruction = "Hold on \(nextMark) and tap to record."
                    }
                } else {
                    instruction = captures.count < 2 ? "Aim at \(nextMark) and hold still." : "Return to \(nextMark) and hold still."
                }
            } else if let stable = aim.stable {
                if let planeID, let center = origin(current) {
                    let span = simd_distance(stable.xz,center.columns.3.xz)
                    ready = FloorBaseline(center: center, plane: planeID, direction: stable) != nil
                    instruction = ready ? "Set the plan’s rightward direction." :
                        (span < 0.5 ? "Move at least 0.5 m from the center." : "The floor level changed. Set the center again.")
                } else {
                    ready = !hasCenter
                    instruction = ready ? "Set the plan center on the floor." : "Finding the center again…"
                }
            } else {
                instruction = hasCenter ? "Aim to the right of the center and pause." : "Aim at the plan center and hold still."
            }
            if canSetPoint != ready { canSetPoint = ready }
            if status != instruction { status = instruction }
        }
        guard frame.timestamp - lastFrame > 0.20 else { return }
        lastFrame = frame.timestamp
        let sensor = frame.sceneDepth.map(depthReading) ?? (depth ? "Depth pending" : "Camera + motion")
        if separateRoom {
            diagnostics = sensor
            return
        }
        let walls = tracks.compactMapValues(\.measurement)
        diagnostics = "\(sensor) · \(walls.count)/\(tracks.count) walls seen from 3+ positions"
        guard proposed == nil else { return }
        let floor = floorUnderCrosshair(view, current)
        status = floor == nil ? "Aim the crosshair at the floor." : "Move past corners to match the plan."
        guard let floor, let plan, walls.count >= 3, !matching, frame.timestamp - lastSolve >= 1.2 else { return }
        let ranked = walls.sorted { $0.value.range < $1.value.range }.prefix(40)
        let source = ProposalEvidence(binding: plan.binding, floor: floor, walls: Dictionary(uniqueKeysWithValues:
            ranked.map { ($0.key, $0.value) }), requestedAt: now)
        matching = true
        lastSolve = frame.timestamp
        let token = generation
        Task {
            let candidate = try? await solver.recommend(plan, ranked.map(\.value))
            guard generation == token else { return }
            matching = false
            guard let candidate else { matchNote = "The room match failed. Scan again or place manually."; return }
            guard let pose = candidate.proposedCenter(plan.center, floorY: floor.placement.floorY) else {
                matchNote = candidate.reason
                return
            }
            preview(pose, source: source, matches: candidate.count, note: "\(candidate.count) corners matched. Check scale and direction on site.")
        }
    }

    // The center of the raw depth image is invariant to screen rotation. It is
    // a diagnostic along camera Z, never a correction to plan scale or floor Y.
    private func depthReading(_ data: ARDepthData) -> String {
        let pixels = data.depthMap
        guard CVPixelBufferGetPixelFormatType(pixels) == kCVPixelFormatType_DepthFloat32,
              CVPixelBufferLockBaseAddress(pixels, .readOnly) == kCVReturnSuccess else { return "Depth unavailable" }
        defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
        let x = CVPixelBufferGetWidth(pixels) / 2, y = CVPixelBufferGetHeight(pixels) / 2
        guard let start = CVPixelBufferGetBaseAddress(pixels) else { return "Depth unavailable" }
        let row = start.advanced(by: y * CVPixelBufferGetBytesPerRow(pixels))
        let z = row.assumingMemoryBound(to: Float.self)[x]
        return z.isFinite && z > 0 ? String(format: "Center depth %.2f m", z) : "No center depth"
    }

    func sessionWasInterrupted(_ session: ARSession) {
        guard session === view?.session else { return }
        stop()
        error = "The camera was interrupted. Start a fresh scan before continuing."
    }

    func session(_ session: ARSession, didFailWithError error: Error) {
        guard session === view?.session else { return }
        stop()
        self.error = error.localizedDescription
    }
}
