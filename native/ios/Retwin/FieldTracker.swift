import ARKit
import AVFoundation
import Metal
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

private extension MeshChunk {
    /// Copy one scene reconstruction anchor into world space. The Metal
    /// buffers belong to ARKit and must not outlive the delegate callback.
    init?(_ anchor: ARMeshAnchor) {
        let geometry = anchor.geometry
        let source = geometry.vertices, element = geometry.faces
        guard source.format == .float3, element.indexCountPerPrimitive == 3, element.bytesPerIndex == 4,
              (1...65_536).contains(source.count), (1...131_072).contains(element.count) else { return nil }
        let transform = anchor.transform
        let base = source.buffer.contents().advanced(by: source.offset)
        var points = [XYZ]()
        points.reserveCapacity(source.count)
        for i in 0..<source.count {
            let p = base.advanced(by: i * source.stride).assumingMemoryBound(to: Float.self)
            let world = transform * SIMD4(p[0], p[1], p[2], 1)
            points.append(XYZ(world.x, world.y, world.z))
        }
        let indices = element.buffer.contents().assumingMemoryBound(to: UInt32.self)
        var faces = [SIMD3<UInt32>]()
        faces.reserveCapacity(element.count)
        for i in 0..<element.count { faces.append(SIMD3(indices[3*i], indices[3*i+1], indices[3*i+2])) }
        var kinds = [UInt8]()
        if let labels = geometry.classification, labels.format == .uchar, labels.count == element.count {
            let start = labels.buffer.contents().advanced(by: labels.offset)
            kinds = (0..<labels.count).map { start.advanced(by: $0 * labels.stride).assumingMemoryBound(to: UInt8.self).pointee }
        }
        self.init(id: anchor.identifier, vertices: points, faces: faces, kinds: kinds)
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
    func retape(_ plan: Plan, _ id: String) throws -> (Plan,TapeRoute) {
        let next = try plan.replacingTape(with: id, engine: engine())
        return (next, TapeRoute(next))
    }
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
    enum Method { case grid, sight, marks, walls }
    enum Phase { case place, tape, check, manual }
    @Published private(set) var method: Method = .grid
    @Published private(set) var phase: Phase = .place
    @Published private(set) var caution = ""
    @Published private(set) var suggestion: XZ?
    @Published private(set) var cue: Cue?
    @Published private(set) var canResume = false
    @Published private(set) var recovering = false
    @Published private(set) var arrowNote = ""
    @Published private(set) var snapped = false
    @Published private(set) var centerSupported = false

    struct Cue: Equatable {
        enum Target { case next, inspect, shift, obstacle }
        let point: CGPoint
        let angle: Double
        let target: Target
    }
    private var pausedAt: TimeInterval?
    private var route: TapeRoute?
    private var trail = TapeHistory()
    private var nextScan = 0.0
    private var dragStart: XZ?
    private var dragBase: XZ?
    private var angleBase: Float?
    private var snapBasis: FloorGridBasis?
    private var cell: GridSnap.Choice?
    private var lockedSize: XZ?
    private var raised = [XZ]()
    private var sampledAt = -Double.infinity
    private var obstacleMap = ObstacleMap()
    private enum WorldCue {
        case obstacle(XZ)
        case course(XZ,XZ)
        case inspect(XZ)
        case shift(XZ,XZ)
    }
    private var worldCue: WorldCue?
    private var lastWarning = ""
    private var activeRun: Int?
    private var direction: Float = 1
    private var chosenStation: Float?
    private var lastImpact = 0.0
    @Published private(set) var plan: Plan?
    @Published private(set) var view: ARView?
    @Published private(set) var opening = false
    @Published private(set) var importFailed = false
    @Published private(set) var status = fieldText("Open a plan to begin.")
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
    @Published private(set) var changingTape = false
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
    /// LiDAR devices build the room model from ARKit scene reconstruction.
    let meshing = ARWorldTrackingConfiguration.supportsSceneReconstruction(.meshWithClassification) ||
        ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh)
    private var roomBuilder = RoomBuilder()
    private var room: RoomModel?
    private var roomFloor: RoomFloor?
    private var sentFloor: RoomFloor?
    private var meshPending = Set<UUID>()
    private var meshRemoved = [UUID]()
    private var meshSentAt = -Double.infinity

    private let solver = Solver()
    private var anchor: ARAnchor?
    private var basis = matrix_identity_float4x4
    private var aim = FloorAim()
    private let grid = FloorGrid()
    private var resumeAfterPermission = false
    private var starting = false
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
        do {
            plan = try await solver.open(url)
            importFailed = false
            record = nil
            route = nil
            status = fieldText("Find a clear floor where you want this layout.")
        } catch {
            importFailed = true
            status = fieldText("Import failed. The previous plan is shown for review only. Open a valid plan to restart.")
            self.error = error.localizedDescription
        }
        opening = false
        if !importFailed { await start() }
    }

    func becameActive() async {
        if resumeAfterPermission { await start() }
    }

    private func refreshCheckpoints() {
        checkpoints?.isEnabled = guidesReady && selection == nil && phase == .manual
    }

    func start() async {
        guard supported, let plan, !opening, !starting, !importFailed, view == nil else { return }
        resumeAfterPermission = false
        starting = true
        defer { starting = false }
        let token = generation
        guard await AVCaptureDevice.requestAccess(for: .video) else {
            error = fieldText("Allow camera access for retwin in Settings.")
            return
        }
        guard generation == token, view == nil, !opening, self.plan?.binding == plan.binding else { return }
        // The system camera prompt can return just before the scene becomes active.
        guard UIApplication.shared.applicationState == .active else {
            resumeAfterPermission = UIApplication.shared.applicationState == .inactive
            return
        }
        do {
            let geometry = try tapeMesh(plan)
            guides = ModelEntity(mesh: geometry, materials: materials(plan))
            route = TapeRoute(plan)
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
            self.error = fieldText("Unable to draw this plan. Reduce the number of points and export it again.")
            return
        }
        // Prepare the static tile before the first tracked frame arrives.
        grid.prepare()
        let camera = ARView(frame: .zero, cameraMode: .ar, automaticallyConfigureSession: false)
        let config = ARWorldTrackingConfiguration()
        config.worldAlignment = .gravity
        config.planeDetection = [.horizontal, .vertical]
        if depth { config.frameSemantics.insert(.sceneDepth) }
        // Occlusion stays off. Floor mesh noise would hide tape guides that lie on the floor.
        if ARWorldTrackingConfiguration.supportsSceneReconstruction(.meshWithClassification) {
            config.sceneReconstruction = .meshWithClassification
        } else if ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) {
            config.sceneReconstruction = .mesh
        }
        dropRoom()
        camera.session.delegateQueue = .main
        camera.session.delegate = self
        status = meshing ? fieldText("Walk slowly. Show the floor around the work area.") : fieldText("Move slowly to find the floor.")
        view = camera
        camera.session.run(config, options: [.resetTracking, .removeExistingAnchors])
        watchdog = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(75))
                guard !Task.isCancelled, let self else { return }
                if let since = self.pausedAt, CACurrentMediaTime() - since > 12 {
                    self.withdraw(fieldText("Could not recover the previous view."))
                } else if self.frames.expired(now: CACurrentMediaTime()) {
                    self.withdraw(fieldText("Camera stalled. Wait for fresh tracking."))
                }
            }
        }
    }

    func stop() {
        resumeAfterPermission = false
        watchdog?.cancel()
        watchdog = nil
        view?.session.delegate = nil
        reset()
        dropRoom()
        view?.session.pause()
        checkpoints = nil
        guides = nil
        view = nil
        diagnostics = ""
        if !importFailed { status = fieldText("Camera stopped. Scan the room again to place this plan.") }
    }

    func rescan() {
        reset(keepRoomChoice: true)
        dropRoom()
        if let session = view?.session, let configuration = session.configuration {
            session.run(configuration, options: [.resetTracking, .removeExistingAnchors])
        }
    }

    /// The room model lives as long as the tracking session. A withdrawal or a
    /// pause keeps it. A new session or a tracking reset starts it again.
    private func dropRoom() {
        roomBuilder = RoomBuilder()
        room = nil
        roomFloor = nil
        sentFloor = nil
        meshPending.removeAll()
        meshRemoved.removeAll()
        meshSentAt = -.infinity
    }

    private func noteMesh(_ anchors: [ARAnchor]) {
        guard meshing else { return }
        for case let mesh as ARMeshAnchor in anchors { meshPending.insert(mesh.identifier) }
    }

    private func noteFloor(_ y: Float, _ frame: ARFrame) {
        guard meshing, roomFloor.map({ abs($0.y - y) > RoomModel.floorBand }) ?? true else { return }
        roomFloor = RoomFloor(y: y, center: frame.camera.transform.columns.3.xz)
    }

    /// Copy the newest geometry of changed mesh anchors at most twice a second.
    private func flushMesh(_ frame: ARFrame) {
        guard meshing, frame.timestamp - meshSentAt >= 0.5 else { return }
        var present = Set<UUID>()
        var changed = [MeshChunk]()
        for case let mesh as ARMeshAnchor in frame.anchors {
            present.insert(mesh.identifier)
            guard changed.count < 64, meshPending.contains(mesh.identifier) else { continue }
            meshPending.remove(mesh.identifier)
            if let chunk = MeshChunk(mesh) { changed.append(chunk) }
        }
        meshPending.formIntersection(present)
        let removed = meshRemoved
        guard !changed.isEmpty || !removed.isEmpty || roomFloor != sentFloor else { return }
        meshSentAt = frame.timestamp
        meshRemoved.removeAll()
        sentFloor = roomFloor
        let builder = roomBuilder, floor = roomFloor
        Task { [weak self] in
            let next = await builder.update(changed, removed: removed, floor: floor)
            guard let self, self.roomBuilder === builder, let next,
                  next.revision > (self.room?.revision ?? 0) else { return }
            self.room = next
        }
    }

    private func usableRoom(_ level: Float) -> RoomModel? {
        guard let room, abs(room.floorY - level) <= RoomModel.floorBand else { return nil }
        return room
    }

    private func reset(keepRoomChoice: Bool = false) {
        grid.clear()
        clearPlacement()
        tracking = false
        frames = FrameEvidence()
        obstacleMap = ObstacleMap()
        sampledAt = -.infinity
        raised = []
        requiresRescan = false
        if !keepRoomChoice {
            method = .grid
            separateRoom = true
            measured = nil
        }
        tracks.removeAll()
        lastFrame = 0
        lastSolve = 0
        status = fieldText("Move slowly and point at the floor.")
    }

    private func clearPlacement() {
        generation += 1
        recovering = false
        canResume = false
        pausedAt = nil
        phase = .place
        resetInteraction()
        snapBasis = nil
        cell = nil
        lockedSize = nil
        centerSupported = false
        snapped = false
        caution = ""
        suggestion = nil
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

    func choose(_ mode: Method) {
        guard !requiresRescan, !recovering, !approved,
              mode != .marks || plan?.measuredMarks != nil else { return }
        clearPlacement()
        grid.clear()
        method = mode
        separateRoom = mode != .walls
        measured = mode == .marks ? plan?.measuredMarks : nil
        switch mode {
        case .grid: status = fieldText("Look around, then pause over the floor.")
        case .sight: status = fieldText("Aim at the center of your layout.")
        case .marks: status = fieldText("Measure the two marks on the floor.")
        case .walls: status = fieldText("Move past wall corners, then look at the floor.")
        }
    }

    func restartCenter() {
        guard !requiresRescan else { return }
        clearPlacement()
        status = measured == nil ? fieldText("Aim at the center of your new layout.") : fieldText("Aim at mark A.")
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
                withdraw(fieldText("A placement anchor was lost."))
            }
            return false
        }
        var radius = simd_length(plan.size) / 2 + simd_length(offset)
        if let measured {
            guard captures.count >= 2,
                  simd_distance(center.columns.3.xyz,captures[0].position) <= min(plan.driftLimit,measured.limit),
                  simd_distance(end.transform.columns.3.xyz,captures[1].position) <= min(plan.driftLimit,measured.limit) else {
                withdraw(fieldText("One of the two marks moved."))
                return false
            }
            radius += simd_distance(plan.center,measured.a.xz)
        }
        guard baseline.holds(center: center, tip: end.transform, radius: radius) else {
            withdraw(fieldText("The direction or span changed."))
            return false
        }
        return true
    }

    func setPoint() {
        guard !requiresRescan, separateRoom, !approved, proposed == nil, canSetPoint, let view, let guides, let plan,
              let frame = currentFrame(), let floor = floorUnderCrosshair(view,frame),
              let hit = aim.confirmed(by: floor.hit, at: frame.timestamp) else {
            canSetPoint = false
            status = fieldText("Hold the crosshair still and try again.")
            return
        }
        aim = FloorAim()
        canSetPoint = false
        let source = ProposalEvidence(binding: plan.binding, floor: floor, walls: [:], requestedAt: CACurrentMediaTime())
        guard supports(source, frame, plan) else {
            status = fieldText("Floor evidence changed. Aim at a clear area of floor.")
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
            status = measured == nil ? fieldText("Move toward the right side of your plan.") : fieldText("Aim at B.")
            return
        }
        guard let root, let planeID, let current = origin(frame), centerStillHeld(frame, plan) else {
            withdraw(fieldText("The first point moved."))
            return
        }
        let placement: Placement
        let note: String
        if let measured, captures.count >= 2 {
            guard pairHeld(frame, plan) else { return }
            captures.append(hit)
            span = nil
            if captures.count == 3 {
                status = fieldText("Return to B for the final check.")
                return
            }
            guard let fit = measured.fit(captures, planCenter: plan.center) else {
                withdraw(fieldText("The two measurements disagree."))
                return
            }
            placement = fit.placement
            note = fieldFormat("A–B vs plan (max) %.1f mm · Return gap (max) %.1f mm · Scale 1:1",
                          fit.worstSpanError * 1000, fit.closure * 1000)
        } else {
            guard let line = FloorBaseline(center: current, plane: planeID, direction: hit, measured: measured) else {
                status = fieldText("Check the same floor and the distance between points.")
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
                status = fieldText("Return to A and aim at the physical mark again.")
                return
            }
            placement = line.placement
            note = fieldFormat("Direction span %.2f m · Scale 1:1", line.span)
        }
        basis = current
        evidence = source
        guides.isEnabled = false
        guides.transform = Transform(matrix: basis.inverse * placement.matrix(planCenter: plan.center))
        root.addChild(guides)
        proposed = placement
        appearance()
        matchNote = floor.classified ? note : fieldFormat("Unclassified surface. Check this is the floor. %@", note)
        status = method == .grid ? fieldText("Drag between grid points. Turn with two fingers.") : fieldText("Check the position before placing.")
    }

    private func preview(_ placement: Placement, source: ProposalEvidence, matches: Int = 0, note: String) {
        guard let view, let guides, let plan, let frame = currentFrame(),
              source.validResult(for: plan.binding, now: CACurrentMediaTime()),
              supports(source, frame, plan) else {
            if proposed != nil { withdraw(fieldText("The new location could not be confirmed.")) }
            else { matchNote = fieldText("The reference changed. Check the floor and scan the corners again.") }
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
        appearance()
        matchCount = matches
        matchNote = source.floor.classified ? note : fieldFormat("Unclassified surface. Check this is the floor. %@", note)
        status = method == .grid ? fieldText("Drag between grid points. Turn with two fingers.") : fieldText("Check the position before placing.")
    }

    func move(_ change: XZ) {
        guard !approved, method != .grid else { return }
        offset += change
    }

    private var adjusted: Placement? {
        guard let proposed else { return nil }
        if method == .grid { return cell?.pose ?? proposed }
        return Placement(center: proposed.center + Placement.rotate(offset, by: proposed.angle),
                         angle: proposed.angle + degrees * .pi / 180, floorY: proposed.floorY)
    }

    private func reposition() {
        guard !approved, !recovering, let pose = adjusted, let plan, anchor != nil else { return }
        independentlyChecked = false
        suggestion = nil
        worldCue = nil
        cue = nil
        nextScan = 0
        centerSupported = false
        if matchCount > 0 || measured != nil { matchNote = fieldText("Adjusted manually. Check position and heading again.") }
        matchCount = 0
        guides?.transform = Transform(matrix: basis.inverse * pose.matrix(planCenter: plan.center))
    }

    func approve(replacing: UUID? = nil) {
        guard !approved, record?.id == replacing, !exporting, reportFile == nil,
              !recovering, guidesReady, let frame = currentFrame(),
              checkPlacement(frame), let pose = adjusted, let plan else { return }
        if method == .grid {
            // Check the latest camera frame, not the last rendered button state.
            observeDepth(frame, floorY: pose.floorY)
            guard placementAllowed(pose, plan: plan, frame: frame) else {
                centerSupported = false
                updatePlacement(frame, plan: plan, pose: pose)
                return
            }
        }
        record = FieldRecord(placement: pose, plan: plan, matches: matchCount,
                             room: fieldRoom(frame, pose: pose, plan: plan))
        lockedSize = plan.occupiedSize
        approved = true
        matchNote = ""
        setPhase(.tape)
    }

    func clearPoint() {
        marker?.removeFromParent()
        marker = nil
        selection = nil
        if approved && phase == .manual { status = fieldText("Tap a corner to record an independent measurement.") }
    }

    func pick(_ screen: CGPoint) {
        if phase == .tape { selectRun(screen); return }
        guard phase == .manual, approved, !recovering, let frame = currentFrame(), checkPlacement(frame), let view, let plan,
              record?.belongs(to: plan) == true, let guides, let ray = view.ray(through: screen) else { return }
        clearPoint()
        let local = guides.transformMatrix(relativeTo: nil).inverse
        let camera = local * SIMD4(ray.origin, 1), direction = local * SIMD4(ray.direction, 0)
        guard direction.y < -0.01, camera.y > 0 else { return }
        let hit = camera.xz - direction.xz * (camera.y / direction.y)
        guard let point = plan.nearestPoint(to: hit, within: 0.3) else {
            status = fieldText("Move closer and tap a corner or the end of a floor line.")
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
        status = fieldText("Measure from the marked point to an independent reference.")
    }

    func recordMiss(_ text: String, at point: Plan.Point) {
        guard phase == .manual, approved, !recovering, independentlyChecked,
              let frame = currentFrame(), checkPlacement(frame),
              let selection, point == selection, let plan, record?.belongs(to: plan) == true else { return }
        guard let miss = Double(text.replacingOccurrences(of: ",", with: ".")),
              miss.isFinite, (0...1_000_000).contains(miss) else {
            error = fieldText("Enter a distance in millimeters, including zero.")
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
            status = fieldText("Miss recorded. Tap another floor point or share the report.")
        } catch { self.error = fieldText("This report already contains 500 points. Share it before starting another.") }
    }

    func share() async {
        guard !opening, !exporting, reportFile == nil, selection == nil, let plan, let record,
              record.belongs(to: plan) else { return }
        exporting = true
        defer { exporting = false }
        do {
            let bytes = try await solver.report(plan, record)
            guard record.stillCurrent(self.record, plan: self.plan), selection == nil else {
                error = fieldText("The record changed. Review it and share again.")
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
        status = hadPosition ? fieldFormat("%@ Tap Rescan to start over.", reason) : reason
        diagnostics = fieldText("Guides hidden")
    }

    private func currentFrame() -> ARFrame? {
        guard !recovering, tracking, let frame = view?.session.currentFrame,
              case .normal = frame.camera.trackingState,
              frames.current(now: CACurrentMediaTime(), newest: frame.timestamp) else {
            if tracking { withdraw(fieldText("Camera tracking changed. Find the floor again.")) }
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
            withdraw(fieldText("Floor or wall evidence changed. Scan again."))
            return false
        }
        guard root?.isAnchored == true, frame.anchors.contains(where: { $0.identifier == anchor?.identifier }) else {
            if guidesReady || CACurrentMediaTime() - anchorRequested > 1 {
                withdraw(fieldText("The placement anchor was lost. Scan again."))
            }
            return false
        }
        guard pairHeld(frame, plan) else { return false }
        if approved && method == .grid && !placementAllowed(pose, plan: plan, frame: frame) {
            withdraw(fieldText("The floor no longer supports the placement."))
            return false
        }
        guard plan.agrees(rendered: guides.transformMatrix(relativeTo: nil), with: pose) else {
            withdraw(fieldText("The displayed position moved. Establish a fresh placement."))
            return false
        }
        if !guidesReady && !recovering {
            guides.isEnabled = true
            guidesReady = true
            feedback()
        }
        return true
    }

    func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
        guard session === view?.session else { return }
        if case .normal = camera.trackingState { return }
        pauseTracking(camera.trackingState)
    }

    nonisolated func sessionShouldAttemptRelocalization(_ session: ARSession) -> Bool { false }

    func session(_ session: ARSession, didAdd anchors: [ARAnchor]) {
        guard session === view?.session else { return }
        noteMesh(anchors)
    }

    func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) {
        guard session === view?.session else { return }
        noteMesh(anchors)
        guard tracking, !approved, !recovering,
              let camera = currentFrame()?.camera.transform.columns.3 else { return }
        grid.changed(anchors)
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
        if matchCount > 0, evidence?.expanded(in: tracks) == true {
            // Keep the room observations so the next solve can see competing bays.
            clearPlacement()
            lastSolve = 0
            matchNote = fieldText("The reference changed. Check the floor and scan the corners again.")
        }
    }

    func session(_ session: ARSession, didRemove anchors: [ARAnchor]) {
        guard session === view?.session else { return }
        for removed in anchors {
            if removed is ARMeshAnchor {
                meshPending.remove(removed.identifier)
                meshRemoved.append(removed.identifier)
            }
            grid.clear(removing: removed.identifier)
            tracks[removed.identifier] = nil
            if removed.identifier == anchor?.identifier || removed.identifier == tip?.identifier ||
                removed.identifier == evidence?.floor.id ||
                evidence?.walls[removed.identifier] != nil {
                withdraw(fieldText("The placement was lost. Scan again."))
            }
        }
    }

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard !requiresRescan, let view, session === view.session else { return }
        let now = CACurrentMediaTime()
        guard let current = session.currentFrame else { return }
        guard case .normal = frame.camera.trackingState, case .normal = current.camera.trackingState else {
            pauseTracking(current.camera.trackingState)
            return
        }
        switch frames.receive(captured: frame.timestamp, newest: current.timestamp, now: now, normal: true) {
        case .settling: return
        case .lost: withdraw(fieldText("Camera timing changed. Find the floor again.")); return
        case .ready: break
        }
        tracking = true
        flushMesh(current)
        if proposed != nil && !checkPlacement(current) { return }
        if recovering {
            if !canResume {
                canResume = true
                status = fieldText("Look at your starting point. Does the room still match?")
            }
            return
        }
        guard !view.bounds.isEmpty else { return }
        if let pose = adjusted, let plan {
            if method == .grid && phase == .place {
                grid.display(evidence?.floor.hit, frame: current, view: view, preserving: snapBasis)
            }
            if now >= nextScan {
                nextScan = now + (phase == .place ? 0.3 : 0.10)
                updateSpatial(current, view: view)
            }
            refreshCue(view: view, model: pose.matrix(planCenter: plan.center), level: pose.floorY)
        }
        if separateRoom && proposed == nil {
            if hasCenter, let plan {
                guard centerStillHeld(current,plan) else {
                    withdraw(fieldText("The first point moved."))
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
            if let hit { noteFloor(hit.position.y, current) }
            var ready = false
            let instruction: String
            if method == .grid {
                grid.display(hit, frame: current, view: view)
                if let hit { observeDepth(current, floorY: hit.position.y) }
                if let stable = aim.confirmed(by: hit, at: current.timestamp),
                   let floor = floorUnderCrosshair(view,current),
                   floor.id == stable.plane, let plan {
                    let samples = CameraSamples(current).floorSamples(floorY: stable.position.y)
                    if samples.centerBlocked {
                        instruction = fieldText("Move the circle away from the obstacle.")
                    } else {
                        proposeGrid(frame: current, floor: floor, point: stable, view: view, plan: plan)
                        return
                    }
                } else {
                    instruction = hit == nil ? fieldText("Look around and show the floor.") : fieldText("Pause over the spot you want.")
                }
            } else if hit == nil {
                instruction = fieldText("Point down at a clear floor and move closer.")
            } else if let planeID, planeID != hit?.plane {
                instruction = fieldText("Return to the same floor or start again.")
            } else if let measured {
                if let stable = aim.stable {
                    if let issue = measured.issue(after: captures, adding: stable) {
                        instruction = issue
                    } else if captures.count == 1 && origin(current).flatMap({
                        FloorBaseline(center: $0, plane: stable.plane, direction: stable, measured: measured)
                    }) == nil {
                        instruction = fieldText("Check the distance from A to B.")
                    } else {
                        ready = true
                        instruction = fieldFormat("Hold on %@ and tap to record.", nextMark)
                    }
                } else {
                    instruction = captures.count < 2 ? fieldFormat("Aim at %@ and hold still.", nextMark) : fieldFormat("Return to %@ and hold still.", nextMark)
                }
            } else if let stable = aim.stable {
                if let planeID, let center = origin(current) {
                    let span = simd_distance(stable.xz,center.columns.3.xz)
                    ready = FloorBaseline(center: center, plane: planeID, direction: stable) != nil
                    instruction = ready ? fieldText("Set the plan’s rightward direction.") :
                        (span < 0.5 ? fieldText("Move at least 0.5 m from the center.") : fieldText("The floor level changed. Set the center again."))
                } else {
                    ready = !hasCenter
                    instruction = ready ? fieldText("Set the plan center on the floor.") : fieldText("Finding the center again…")
                }
            } else {
                instruction = hasCenter ? fieldText("Aim to the right of the center and pause.") : fieldText("Aim at the plan center and hold still.")
            }
            if canSetPoint != ready { canSetPoint = ready }
            if status != instruction { status = instruction }
        }
        guard frame.timestamp - lastFrame > 0.20 else { return }
        lastFrame = frame.timestamp
        var sensor = frame.sceneDepth.map(depthReading) ?? (depth ? fieldText("Depth pending") : fieldText("Camera + motion"))
        if let room { sensor = fieldFormat("%@ · Room model: %.1f m² of floor", sensor, room.floorArea) }
        if separateRoom {
            diagnostics = sensor
            return
        }
        let walls = tracks.compactMapValues(\.sharedWall)
        diagnostics = fieldFormat("%@ · %ld/%ld walls seen from 3+ positions", sensor, walls.count, tracks.count)
        guard proposed == nil else { return }
        let floor = floorUnderCrosshair(view, current)
        status = floor == nil ? fieldText("Aim the crosshair at the floor.") : fieldText("Move past corners to match the plan.")
        guard let floor, let plan, walls.count >= 3, !matching, frame.timestamp - lastSolve >= 1.2 else { return }
        let ranked = walls.sorted { $0.value.range < $1.value.range }.prefix(40)
        let source = ProposalEvidence(binding: plan.binding, floor: floor, walls: Dictionary(uniqueKeysWithValues:
            ranked.map { ($0.key, $0.value) }), requestedAt: now,
            omittedWalls: Set(walls.keys).subtracting(ranked.map(\.key)))
        matching = true
        lastSolve = frame.timestamp
        let token = generation
        Task {
            let candidate = try? await solver.recommend(plan, ranked.map(\.value))
            guard generation == token else { return }
            matching = false
            if source.expanded(in: tracks) {
                lastSolve = 0
                matchNote = fieldText("The reference changed. Check the floor and scan the corners again.")
                return
            }
            guard let candidate else { matchNote = fieldText("The room match failed. Scan again or place manually."); return }
            guard let pose = candidate.proposedCenter(plan.center, floorY: floor.placement.floorY) else {
                matchNote = candidate.reason
                return
            }
            preview(pose, source: source, matches: candidate.count, note: fieldFormat("%ld corners matched. Check scale and direction on site.", candidate.count))
        }
    }

    // The center of the raw depth image is invariant to screen rotation. It is
    // a diagnostic along camera Z, never a correction to plan scale or floor Y.
    private func depthReading(_ data: ARDepthData) -> String {
        let pixels = data.depthMap
        guard CVPixelBufferGetPixelFormatType(pixels) == kCVPixelFormatType_DepthFloat32,
              CVPixelBufferLockBaseAddress(pixels, .readOnly) == kCVReturnSuccess else { return fieldText("Depth unavailable") }
        defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
        let x = CVPixelBufferGetWidth(pixels) / 2, y = CVPixelBufferGetHeight(pixels) / 2
        guard let start = CVPixelBufferGetBaseAddress(pixels) else { return fieldText("Depth unavailable") }
        let row = start.advanced(by: y * CVPixelBufferGetBytesPerRow(pixels))
        let z = row.assumingMemoryBound(to: Float.self)[x]
        return z.isFinite && z > 0 ? fieldFormat("Center depth %.2f m", z) : fieldText("No center depth")
    }

    func sessionWasInterrupted(_ session: ARSession) {
        guard session === view?.session else { return }
        stop()
        error = fieldText("The camera was interrupted. Start a fresh scan before continuing.")
    }

    func session(_ session: ARSession, didFailWithError error: Error) {
        guard session === view?.session else { return }
        stop()
        self.error = error.localizedDescription
    }
}

// MARK: - Direct manipulation and local guidance

extension FieldTracker {
    private func feedback() {
        let now = CACurrentMediaTime()
        guard now - lastImpact > 0.35 else { return }
        lastImpact = now
        UISelectionFeedbackGenerator().selectionChanged()
    }

    private func resetInteraction() {
        endDrag()
        endTurn()
        activeRun = nil
        chosenStation = nil
        direction = 1
        nextScan = 0
        trail = TapeHistory()
        cue = nil
        arrowNote = ""
        worldCue = nil
        lastWarning = ""
    }

    private func materials(_ plan: Plan) -> [UnlitMaterial] {
        let opacity: Float = phase == .check ? 0 : (phase == .place ? 0.58 : 0.91)
        let colors = [UIColor.white] + plan.inks.map {
            UIColor(red: CGFloat($0.x/255), green: CGFloat($0.y/255), blue: CGFloat($0.z/255), alpha: 1)
        }
        return colors.map { color in
            var ink = UnlitMaterial(color: color)
            ink.blending = .transparent(opacity: .init(floatLiteral: opacity))
            return ink
        }
    }

    private func tapeMesh(_ plan: Plan) throws -> MeshResource {
        var mesh = MeshDescriptor(name: "Layout")
        mesh.positions = MeshBuffers.Positions(plan.vertices)
        mesh.primitives = .triangles(plan.triangles)
        mesh.materials = .perFace(plan.materials)
        return try MeshResource.generate(from: [mesh])
    }

    var showsTapePicker: Bool {
        approved && guidesReady && !recovering && !requiresRescan && selection == nil &&
            phase != .place && record?.stopReason == nil
    }

    /// Rebuild and validate against a fresh camera frame before a single
    /// in-place commit. Neither the session nor the anchor is restarted.
    func changeTape(_ id: String, for recordID: UUID) async -> String? {
        let unavailable = fieldText("Couldn’t change tape. Check tracking and try again.")
        guard showsTapePicker, !changingTape, !exporting, reportFile == nil, let current = plan,
              let before = record, before.id == recordID, before.belongs(to: current)
        else { return unavailable }
        if id == current.rollID { return nil }
        let token = generation
        changingTape = true
        defer { changingTape = false }
        do {
            let (next, nextRoute) = try await solver.retape(current, id)
            try Task.checkCancellation()
            guard token == generation, showsTapePicker, !exporting, reportFile == nil,
                  before.stillCurrent(record, plan: plan), let guides, let pose = adjusted,
                  let route, route.runs.map(\.id) == nextRoute.runs.map(\.id),
                  let revised = before.replacingTape(from: current, to: next) else { return unavailable }
            let geometry = try tapeMesh(next)
            guard let frame = currentFrame(), checkPlacement(frame),
                  let actual = next.displayedPose(guides.transformMatrix(relativeTo: nil), locked: pose)
            else { return unavailable }
            observeDepth(frame, floorY: pose.floorY)
            guard tapeFits(next, at: pose, rendered: actual, frame: frame) else {
                return fieldText("This width needs more clear floor. Scan the edges or try a narrower roll.")
            }

            guides.model = ModelComponent(mesh: geometry, materials: materials(next))
            self.route = nextRoute
            plan = next
            record = revised
            independentlyChecked = false
            // Keep the current strip and walking direction. Discard only the
            // visual evidence and arrows computed against its former edges.
            trail.reset()
            lastWarning = ""
            arrowNote = ""
            worldCue = nil
            cue = nil
            nextScan = 0
            if phase == .manual { status = fieldText("Tap a corner for an independent check.") }
            else { status = phase == .check ? fieldText("Point at the tape you laid.") : fieldText("Follow the tape. Tap a strip to start there.") }
            feedback()
            return nil
        } catch { return unavailable }
    }

    private func tapeFits(_ next: Plan, at pose: Placement, rendered: Placement, frame: ARFrame) -> Bool {
        // A manually surveyed plan may meet a wall by design. Recheck its
        // physical bounds whenever the replacement expands the envelope.
        guard let plan else { return false }
        let expands = next.occupiedSize.x > plan.occupiedSize.x || next.occupiedSize.y > plan.occupiedSize.y
        if method != .grid && !expands { return true }
        let axes = snapBasis ?? FloorGridBasis(origin: pose.center, heading: pose.angle)
        guard let room = roomModel(frame, plan: next, grid: axes),
              room.supported(pose), room.blocker(pose) == nil,
              room.supported(rendered), room.blocker(rendered) == nil else { return false }
        return confirmedSupport(rendered, next, corners: expands)
    }

    private func appearance() {
        // The field plan contains only real tape geometry. No synthetic walls
        // or regenerated scan geometry. Hide every band during image inspection.
        if let plan { guides?.model?.materials = materials(plan) }
        refreshCheckpoints()
    }

    func setPhase(_ next: Phase) {
        guard approved, next != .place, !recovering, guidesReady,
              let current = currentFrame(), checkPlacement(current) else { return }
        clearPoint()
        resetInteraction()
        grid.clear()
        phase = next
        caution = ""
        suggestion = nil
        independentlyChecked = false
        switch next {
        case .tape: status = fieldText("Follow the tape. Tap a strip to start there.")
        case .check: status = fieldText("Point at the tape you laid.")
        case .manual: status = fieldText("Tap a corner for an independent check.")
        case .place: return
        }
        appearance()
        feedback()
    }

    func moveAgain() {
        guard !recovering, approved, record?.marks.isEmpty == true, !exporting, reportFile == nil,
              let current = currentFrame(), checkPlacement(current) else { return }
        approved = false
        lockedSize = nil
        record = nil
        phase = .place
        clearPoint()
        resetInteraction()
        appearance()
        status = method == .grid ? fieldText("Drag between grid points. Turn with two fingers.") : fieldText("Check the position before placing.")
    }

    private func pauseTracking(_ state: ARCamera.TrackingState) {
        grid.clear()
        guard !requiresRescan else { return }
        let message: String
        switch state {
        case .limited(.excessiveMotion): message = fieldText("Slow down. Hold the phone steady.")
        case .limited(.insufficientFeatures): message = fieldText("Show a textured part of the floor in better light.")
        case .limited(.relocalizing): message = fieldText("Look back at the corner where you started.")
        default: message = fieldText("Look around the room slowly.")
        }
        guard proposed != nil else {
            if hasCenter || matching { withdraw(fieldText("Camera tracking changed.")); return }
            aim = FloorAim()
            frames = FrameEvidence()
            canSetPoint = false
            tracking = false
            if status != message { status = message }
            return
        }
        guard guidesReady || recovering else { withdraw(fieldText("The position was lost.")); return }
        // Freeze the original anchor and require a return to exactly that
        // support. Any change in height, extents, identity or time fails shut.
        if !recovering {
            pausedAt = CACurrentMediaTime()
            recovering = true
            independentlyChecked = false
            guides?.isEnabled = false
            guidesReady = false
            clearPoint()
            resetInteraction()
            caution = ""
            suggestion = nil
        }
        canResume = false
        tracking = false
        frames = FrameEvidence()
        if status != message { status = message }
    }

    func resume() {
        guard recovering, canResume, let since = pausedAt, CACurrentMediaTime() - since <= 12 else { return }
        recovering = false
        pausedAt = nil
        canResume = false
        guard let frame = currentFrame(), checkPlacement(frame) else {
            withdraw(fieldText("The previous position could not be restored."))
            return
        }
        if approved { setPhase(phase) } else { status = fieldText("Check the position before placing.") }
    }

    private func onFloor(_ screen: CGPoint, _ y: Float) -> XZ? {
        guard let ray = view?.ray(through: screen) else { return nil }
        return Surface.intersect(ray.origin,ray.direction,floorY: y)
    }

    // Any observed vertical partition can block a snap. Only stable walls
    // observed from separated viewpoints can attract a keyed placement.
    private func walls(_ frame: ARFrame, forPrint: Bool = false) -> [Wall] {
        frame.anchors.compactMap { a -> Wall? in
            guard let wall = a as? ARPlaneAnchor, wall.alignment == .vertical else { return nil }
            let m = wall.transform, c = (m * SIMD4(wall.center,1)).xz
            let n = m.columns.1.xz
            guard simd_length(n) > 0.99 else { return nil }
            let axis = simd_normalize(XZ(-n.y,n.x))
            let extents = wall.geometry.boundaryVertices.map { simd_dot((m * SIMD4($0,1)).xz - c,axis) }
            guard let a = extents.min(), let b = extents.max(), b - a > 0.05 else { return nil }
            if wall.classification == .wall || wall.unclassified,
               let multi = tracks[wall.identifier]?.measurement, multi.scatter < 35,
               abs(simd_dot(multi.a-c,n)) < 0.04, abs(simd_dot(multi.b-c,n)) < 0.04 {
                return Wall(a: c + a * axis, b: c + b * axis, range: multi.range,
                            incidence: multi.incidence, scatter: multi.scatter, views: multi.views)
            }
            // Keep single-view obstacles in collision tests. Print a wall only
            // when classified by ARKit or supported by the observations above.
            if forPrint && wall.classification != .wall { return nil }
            return Wall(a: c + a * axis, b: c + b * axis, range: 0, incidence: 0, scatter: 0, views: 1)
        }
    }

    /// Called only on approval, after checkPlacement verified this same frame.
    private func fieldRoom(_ frame: ARFrame, pose: Placement, plan: Plan) -> FieldRoom? {
        guard let id = evidence?.floor.id else { return nil }
        var floors = [[XZ]]()
        for case let plane as ARPlaneAnchor in frame.anchors where plane.alignment == .horizontal {
            let accepted = plane.identifier == id
            let level = (plane.transform * SIMD4(plane.center,1)).y
            guard accepted || (plane.classification == .floor && abs(level - pose.floorY) <= plan.driftLimit) else { continue }
            let vertices = plane.geometry.boundaryVertices
            guard (3...2048).contains(vertices.count) else { continue }
            let polygon = vertices.map { (plane.transform * SIMD4($0,1)).xz }
            if accepted { floors.insert(polygon, at: 0) }
            else if floors.count < 64 { floors.append(polygon) }
        }
        let mesh = usableRoom(pose.floorY)
        if let mesh { floors = mesh.floorOutlines(around: pose.center) + floors }
        return FieldRoom(placement: pose, planCenter: plan.center, floors: floors,
                         walls: RoomModel.adding(mesh?.walls ?? [], to: walls(frame, forPrint: true)))
    }

    private func proposeGrid(frame: ARFrame, floor: FloorObservation, point: FloorAim.Hit, view: ARView, plan: Plan) {
        let a = CGPoint(x: view.bounds.midX - 12, y: view.bounds.midY)
        let b = CGPoint(x: view.bounds.midX + 12, y: view.bounds.midY)
        let level = point.position.y
        guard let left = onFloor(a,level), let right = onFloor(b,level), simd_distance(left,right) > 0.001 else {
            status = fieldText("Point further down at the floor.")
            return
        }
        let heading = atan2(right.y - left.y,right.x - left.x)
        let target = Placement(center: point.xz, angle: heading, floorY: level)
        guard let axes = grid.basis,
              let room = roomModel(frame, plan: plan, floor: floor.id, grid: axes),
              let choice = room.resolve(target, preview: true) else {
            status = fieldText("No clear position here. Scan more floor.")
            return
        }
        let source = ProposalEvidence(binding: plan.binding, floor: floor, walls: [:], requestedAt: CACurrentMediaTime())
        preview(choice.pose, source: source, note: choice.keyed ? fieldText("Aligned with a wall") : fieldText("On the floor grid"))
        guard proposed != nil else { return }
        snapBasis = axes
        cell = choice
        snapped = choice.keyed
    }

    private func observeDepth(_ frame: ARFrame, floorY: Float) {
        noteFloor(floorY, frame)
        guard frame.timestamp - sampledAt >= 0.12 else { return }
        sampledAt = frame.timestamp
        raised = obstacleMap.add(CameraSamples(frame).floorSamples(floorY: floorY).raised, time: frame.timestamp)
    }

    private func roomModel(_ frame: ARFrame, plan: Plan, floor id: UUID? = nil, grid axes: FloorGridBasis? = nil) -> GridSnap? {
        guard let axes = axes ?? snapBasis, let id = id ?? evidence?.floor.id,
              let plane = frame.anchors.first(where: { $0.identifier == id }) as? ARPlaneAnchor else { return nil }
        let boundary = plane.geometry.boundaryVertices.map { (plane.transform * SIMD4($0,1)).xz }
        let level = (plane.transform * SIMD4(plane.center,1)).y
        let raisedPlanes = frame.anchors.compactMap { anchor -> [XZ]? in
            guard let other = anchor as? ARPlaneAnchor, other.alignment == .horizontal,
                  other.identifier != id, other.classification != .ceiling,
                  (0.09...2.2).contains((other.transform * SIMD4(other.center,1)).y - level) else { return nil }
            return other.geometry.boundaryVertices.map { (other.transform * SIMD4($0,1)).xz }
        }
        let mesh = usableRoom(level)
        return GridSnap(grid: axes, size: plan.occupiedSize, floor: boundary,
                        walls: RoomModel.adding(mesh?.walls ?? [], to: walls(frame)),
                        raised: raised, observer: frame.camera.transform.columns.3.xz, elevated: raisedPlanes, mesh: mesh)
    }

    // Drag and rotation supply intent only. No continuous touch transform ever
    // reaches the guide. If no admissible snap exists the old pose stays put.
    private func requestSnap(_ target: Placement, frame: ARFrame) {
        guard !approved, method == .grid, let plan, let current = cell else { return }
        observeDepth(frame, floorY: target.floorY)
        guard let room = roomModel(frame, plan: plan), let choice = room.resolve(target, keeping: current) else {
            status = fieldText("No clear position here. Scan more floor.")
            return
        }
        status = fieldText("Drag between grid points. Turn with two fingers.")
        guard current != choice else { return }
        cell = choice
        snapped = choice.keyed
        matchNote = choice.keyed ? fieldText("Aligned with a wall") : fieldText("On the floor grid")
        reposition()
        feedback()
    }

    func drag(_ from: CGPoint, to current: CGPoint) {
        guard phase == .place, method == .grid, angleBase == nil, !recovering, guidesReady,
              let pose = adjusted, let frame = currentFrame(),
              checkPlacement(frame), let p = onFloor(current,pose.floorY) else { return }
        if dragStart == nil {
            dragStart = onFloor(from,pose.floorY)
            dragBase = pose.center
        }
        guard let dragStart, let base = dragBase else { return }
        let center = base + p - dragStart
        guard simd_distance(center,frame.camera.transform.columns.3.xz) < 6 else { return }
        requestSnap(Placement(center: center, angle: pose.angle, floorY: pose.floorY), frame: frame)
    }

    func endDrag() { dragStart = nil; dragBase = nil }

    func turn(_ radians: Float) {
        guard phase == .place, method == .grid, !recovering, guidesReady, let pose = adjusted,
              let frame = currentFrame(), checkPlacement(frame) else { return }
        if angleBase == nil { endDrag(); angleBase = pose.angle }
        let target = Placement(center: pose.center, angle: (angleBase ?? pose.angle) + radians, floorY: pose.floorY)
        requestSnap(target, frame: frame)
    }

    func endTurn() { angleBase = nil }

    func useSuggestion() {
        guard phase == .place, method == .grid, !recovering, guidesReady, let pose = adjusted, let delta = suggestion,
              let current = currentFrame(), checkPlacement(current) else { return }
        requestSnap(Placement(center: pose.center + delta, angle: pose.angle, floorY: pose.floorY), frame: current)
    }

    private func placementAllowed(_ pose: Placement, plan: Plan, frame: ARFrame) -> Bool {
        guard let room = roomModel(frame, plan: plan), let cell, room.supported(pose), room.keyHeld(cell, referenceSize: lockedSize),
              room.blocker(pose) == nil else { return false }
        return confirmedSupport(pose, plan, corners: !approved || recovering)
    }

    // Geometric coverage alone cannot rule out a table above the floor.
    // Recheck the nearest physical hit at the proposed center.
    private func confirmedSupport(_ pose: Placement, _ plan: Plan, corners: Bool = false) -> Bool {
        guard let view, let floor = evidence?.floor.id else { return false }
        func hitFloor(_ p: XZ) -> Bool {
            let query = ARRaycastQuery(origin: XYZ(p.x,pose.floorY+0.5,p.y), direction: XYZ(0,-1,0),
                                       allowing: .existingPlaneGeometry, alignment: .horizontal)
            guard let hit = view.session.raycast(query).first else { return false }
            return hit.anchor?.identifier == floor && abs(hit.worldTransform.columns.3.y - pose.floorY) <= plan.driftLimit
        }
        guard hitFloor(pose.center) else { return false }
        // The floor plane is often smaller than the floor that the mesh has seen.
        // The center raycast above still rules out a tabletop over the floor.
        if corners, usableRoom(pose.floorY)?.covers(pose, half: plan.occupiedSize / 2) != true {
            let r = plan.occupiedSize / 2
            for v in [r,-r,XZ(-r.x,r.y),XZ(r.x,-r.y)] {
                if !hitFloor(pose.center + Placement.rotate(v, by: pose.angle)) { return false }
            }
        }
        return true
    }

    private func updatePlacement(_ frame: ARFrame, plan: Plan, pose: Placement) {
        guard method == .grid else {
            // A deliberate wall match or measured baseline may enclose unseen
            // space. Never move it onto the automatic placement grid.
            centerSupported = true
            return
        }
        guard let room = roomModel(frame, plan: plan), let cell else {
            centerSupported = false
            guides?.isEnabled = false
            return
        }
        let blocked = room.blocker(pose)
        let keyed = room.keyHeld(cell)
        let supported = room.supported(pose) && confirmedSupport(pose, plan, corners: true)
        let ready = blocked == nil && supported && keyed
        if centerSupported != ready { centerSupported = ready }
        guides?.isEnabled = blocked == nil && keyed
        if let blocked {
            caution = fieldText("Placement blocked. Move away from the obstacle.")
            worldCue = .obstacle(blocked)
        } else {
            worldCue = nil
            caution = !keyed ? fieldText("The wall reference changed. Choose another position.") :
                supported ? "" : fieldText("Show the floor under the whole outline.")
        }
        if !ready, let nearby = room.resolve(pose, keeping: cell), nearby != cell {
            suggestion = nearby.pose.center - pose.center
        } else { suggestion = nil }
    }

    private func updateSpatial(_ frame: ARFrame, view: ARView) {
        guard let plan, let pose = adjusted, guidesReady else { return }
        observeDepth(frame, floorY: pose.floorY)
        if phase == .place {
            updatePlacement(frame, plan: plan, pose: pose)
            return
        }
        if method == .grid && !placementAllowed(pose, plan: plan, frame: frame) {
            withdraw(fieldText("The floor no longer supports the placement."))
            return
        }
        let camera = CameraSamples(frame)
        guard phase == .tape || phase == .check, let route, !route.runs.isEmpty else { return }
        let reticle = CGPoint(x: view.bounds.midX,y: view.bounds.midY)
        worldCue = nil
        if !arrowNote.isEmpty { arrowNote = "" }
        var observedTape = false
        defer {
            if phase == .check && !observedTape { trail.reset(); lastWarning = "" }
        }
        guard let world = onFloor(reticle,pose.floorY) else {
            status = fieldText("Tilt down toward the floor.")
            return
        }
        let local = plan.center + Placement.rotate(world-pose.center, by: -pose.angle)
        guard let target = route.nearest(local, run: phase == .tape ? activeRun : nil) else { return }
        let run = route.runs[target.run]
        let model = pose.matrix(planCenter: plan.center)
        if phase == .tape {
            if activeRun == nil { chooseRun(target, route: route) }
            let along = chosenStation ?? target.station
            if target.gap < 0.35 { chosenStation = nil }
            let p = run.at(along)
            let next = run.at(along + direction * 0.20)
            let close = simd_distance(local,p) < 0.4
            worldCue = .course(p,next)
            status = close ? fieldText("Follow the strip. Tap another to switch.") : fieldText("Move toward the highlighted strip.")
            return
        }
        let station = target.station
        guard target.gap < 0.15 else { status = fieldText("Aim along a strip of tape."); return }
        guard let line = run.profile(at: station) else {
            if let next = run.nearbyProfile(station) {
                worldCue = .inspect(next.center)
                status = fieldText("Aim at the ring to see both edges.")
            } else { status = fieldText("Choose a straighter stretch away from a corner.") }
            return
        }
        worldCue = .inspect(line.center)
        guard !camera.floorSamples(floorY: pose.floorY).centerBlocked,
              let offset = camera.offset(line, model: model) else {
            status = fieldText("Show both tape edges up close in even light.")
            return
        }
        let sample = TapeHistory.Sample(line: line, offset: offset, time: frame.timestamp, camera: frame.camera.transform.columns.3.xz)
        observedTape = true
        guard let miss = trail.add(sample) else {
            status = fieldText("Move sideways, keeping the same spot in view.")
            return
        }
        // The arrow points from observed tape to intended center. No correction
        // of the camera pose and no grade, even after repeated agreement.
        let warn = abs(miss) > plan.driftLimit
        if warn {
            worldCue = .shift(line.center, line.center + miss * line.normal)
            status = fieldText("Possible offset. Compare the tape with the ring.")
            arrowNote = fieldText("Arrow points toward the plan. Check this spot independently.")
            if lastWarning != line.id { feedback(); lastWarning = line.id }
        } else {
            status = fieldText("Tape seen here. Continue along the strip.")
            arrowNote = fieldText("Camera comparison only. Verify important marks independently.")
            lastWarning = ""
        }
    }

    /// Reproject against every advancing pose, independently of detection
    /// cadence. Never interpolate measurements or pin arrows to stale pixels.
    private func refreshCue(view: ARView, model: simd_float4x4, level: Float) {
        func project(_ p: XZ) -> CGPoint? {
            view.project((model * SIMD4(p.x,0,p.y,1)).xyz)
        }
        var next: Cue?
        switch worldCue {
        case let .obstacle(hit):
            if let screen = view.project(XYZ(hit.x,level,hit.y)) {
                next = Cue(point: screen, angle: 0, target: .obstacle)
            }
        case let .course(p, end):
            if let point = project(p), let aim = project(end), view.bounds.insetBy(dx: 12, dy: 12).contains(point) {
                next = Cue(point: point, angle: atan2(aim.y-point.y,aim.x-point.x),
                           target: simd_distance(end,p) > 0.02 ? .next : .inspect)
            } else {
                next = edgeCue(model: model, target: p, view: view)
            }
        case let .inspect(p):
            if let point = project(p) { next = Cue(point: point,angle: 0,target: .inspect) }
        case let .shift(p,observed):
            if let point = project(p), let seen = project(observed) {
                next = Cue(point: point, angle: atan2(point.y-seen.y,point.x-seen.x), target: .shift)
            }
        case nil: break
        }
        if cue != next { cue = next }
    }

    /// Place the off-screen pointer on the viewport edge. Use screen rays,
    /// so turning the device never swaps left and right.
    private func edgeCue(model: simd_float4x4, target: XZ, view: ARView) -> Cue? {
        let bounds = view.bounds
        let center = CGPoint(x: bounds.midX, y: bounds.midY)
        guard let y = adjusted?.floorY, let o = onFloor(center,y),
              let x = onFloor(CGPoint(x: center.x+5,y: center.y),y),
              let z = onFloor(CGPoint(x: center.x,y: center.y+5),y) else { return nil }
        let m = simd_float2x2(columns: (x-o,z-o))
        guard abs(m.determinant) > 1e-8 else { return nil }
        let v = m.inverse * ((model * SIMD4(target.x,0,target.y,1)).xz - o)
        let scale = max(abs(v.x)/Float(max(1,bounds.midX - 32)),abs(v.y)/Float(max(1,bounds.midY - 62)))
        guard scale > 0 else { return nil }
        let point = CGPoint(x: center.x+CGFloat(v.x/scale),y: center.y+CGFloat(v.y/scale))
        return Cue(point: point, angle: Double(atan2(v.y,v.x)), target: .next)
    }

    private func chooseRun(_ target: TapeRoute.Target, route: TapeRoute) {
        activeRun = target.run
        chosenStation = target.station
        direction = target.station > route.runs[target.run].length/2 ? -1 : 1
    }

    private func selectRun(_ screen: CGPoint) {
        guard !recovering, let plan, let route, let pose = adjusted,
              let current = currentFrame(), checkPlacement(current),
              let world = onFloor(screen, pose.floorY) else { return }
        let local = plan.center + Placement.rotate(world-pose.center, by: -pose.angle)
        guard let point = route.nearest(local), point.gap <= 0.20 else { return }
        chooseRun(point, route: route)
        feedback()
    }

    var multipleRuns: Bool { (route?.runs.count ?? 0) > 1 }
    func nextRun() {
        guard phase == .tape, let route, !route.runs.isEmpty, !recovering else { return }
        activeRun = ((activeRun ?? -1) + 1) % route.runs.count
        chosenStation = 0
        direction = 1
        feedback()
    }
    func reverse() { direction *= -1; feedback() }
}

// The grid follows ARKit's actual floor polygon. Using the rectangular extent
// instead would paint an apparent floor across missing corners and furniture.
// This visual is deliberately independent of the tape, aim and approval state.
@MainActor
private final class FloorGrid {
    private var anchor: AnchorEntity?
    private var model: ModelEntity?
    private(set) var basis: FloorGridBasis?
    private var started = 0.0
    private var planeID: UUID?
    private var dirty = true
    private var opacity: Float = -1
    private lazy var texture = Self.drawTexture()

    func prepare() { _ = texture }

    // Distinct frame snapshots may contain copies of the same plane. Limit
    // mesh uploads to actual changes signaled by the ARKit anchor delegate.
    func changed(_ anchors: [ARAnchor]) {
        if let planeID, anchors.contains(where: { $0.identifier == planeID }) { dirty = true }
    }

    private static func drawTexture() -> MaterialParameters.Texture? {
        let side: CGFloat = 512
        let size = CGSize(width: side, height: side)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let tile = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
            let c = renderer.cgContext
            // A quiet blueprint wash keeps the paper lines legible on light floors.
            c.setFillColor(UIColor(red: 0, green: 89/255, blue: 189/255, alpha: 0.11).cgColor)
            c.fill(CGRect(origin: .zero, size: size))
            let paper = UIColor(red: 248/255, green: 247/255, blue: 241/255, alpha: 1)
            let n = FloorGridBasis.divisions
            for i in 0...n {
                let p = CGFloat(i) * side / CGFloat(n)
                let major = i == 0 || i == n
                c.setStrokeColor(paper.withAlphaComponent(major ? 0.68 : 0.34).cgColor)
                c.setLineWidth(major ? 4 : 2)
                c.move(to: CGPoint(x:p, y:0)); c.addLine(to: CGPoint(x:p, y:side))
                c.move(to: CGPoint(x:0, y:p)); c.addLine(to: CGPoint(x:side, y:p))
                c.strokePath()
            }
            c.setStrokeColor(UIColor(red: 190/255, green: 242/255, blue: 26/255, alpha: 0.88).cgColor)
            c.setLineWidth(5)
            for x in [CGFloat.zero, side] {
                for y in [CGFloat.zero, side] {
                    c.move(to: CGPoint(x:x-12, y:y)); c.addLine(to: CGPoint(x:x+12, y:y))
                    c.move(to: CGPoint(x:x, y:y-12)); c.addLine(to: CGPoint(x:x, y:y+12))
                    c.strokePath()
                }
            }
        }
        guard let image = tile.cgImage,
              let resource = try? TextureResource.generate(from: image, options: .init(semantic: .color)) else { return nil }
        var sampler = MaterialParameters.Texture.Sampler()
        sampler.modify {
            $0.sAddressMode = .repeat
            $0.tAddressMode = .repeat
            $0.minFilter = .linear
            $0.magFilter = .linear
            $0.mipFilter = .linear
            $0.maxAnisotropy = 4
        }
        return .init(resource, sampler: sampler)
    }

    func clear(removing id: UUID? = nil) {
        guard id == nil || id == planeID else { return }
        model?.isEnabled = false
        if let anchor { anchor.scene?.removeAnchor(anchor) }
        anchor = nil
        model = nil
        dirty = true
        planeID = nil
        basis = nil
        opacity = -1
    }

    func display(_ observation: FloorAim.Hit?, frame: ARFrame, view: ARView, preserving fixed: FloorGridBasis? = nil) {
        guard let observation,
              let plane = frame.anchors.first(where: { $0.identifier == observation.plane }) as? ARPlaneAnchor,
              plane.alignment == .horizontal else { clear(); return }
        if plane.identifier != planeID {
            clear()
            let axis = plane.transform.columns.0
            basis = fixed ?? FloorGridBasis(origin: observation.xz, heading: atan2(axis.z, axis.x))
            started = frame.timestamp
        }
        guard let basis, let texture else { return }
        if dirty {
            let g = plane.geometry
            let points = Array(g.vertices)
            guard let indices = FloorGridBasis.faces(points, Array(g.triangleIndices)) else { clear(); return }
            var patch = MeshDescriptor(name: "Observed floor grid")
            patch.positions = MeshBuffers.Positions(points)
            patch.textureCoordinates = MeshBuffers.TextureCoordinates(points.map { basis.textureCoordinates($0, on: plane.transform) })
            patch.primitives = .triangles(indices)
            guard let mesh = try? MeshResource.generate(from: [patch]) else { clear(); return }
            if let model {
                model.model?.mesh = mesh
            } else {
                let root = AnchorEntity(anchor: plane)
                let layer = ModelEntity(mesh: mesh)
                layer.position.y = -0.002
                root.addChild(layer)
                view.scene.addAnchor(root)
                anchor = root
                model = layer
            }
            planeID = plane.identifier
            dirty = false
        }
        let fade = FloorGridBasis.opacity(elapsed: frame.timestamp - started, reducedMotion: UIAccessibility.isReduceMotionEnabled)
        if fade != opacity {
            opacity = fade
            var ink = UnlitMaterial()
            ink.color = .init(tint: .white, texture: texture)
            ink.blending = .transparent(opacity: .init(floatLiteral: fade))
            model?.model?.materials = [ink]
        }
    }
}
