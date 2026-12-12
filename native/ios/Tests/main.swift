import Foundation
import simd

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let engine = try Registration(script: URL(fileURLWithPath: CommandLine.arguments[2]))
let plan = try Plan.open(directory.appendingPathComponent("shop.plan.retwin.json"), engine: engine)
precondition(plan.name == "Shop" && plan.size == XZ(5,3.5) && plan.center == XZ(2.5,1.75))
precondition(plan.vertices.count == 21 && plan.triangles.count == 144)
precondition(plan.vertices.allSatisfy { $0.y == 0 })
precondition(plan.materials.count * 3 == plan.triangles.count)
precondition(simd_distance(plan.vertices[2], XYZ(0.0475,0,0.0475)) < 1e-6)
let sides = try Plan.open(directory.appendingPathComponent("sides.plan.retwin.json"), engine: engine)
precondition(sides.lanes.allSatisfy { $0.width == 0.024 })
let expected: [Float] = [-0.024,0.024,0.012,0.024,-0.024]
precondition(sides.lanes.map { $0.band[1][0].z } == expected)
precondition(sides.lanes[2].band[0][0].z == -0.012)
for name in ["report", "stale", "backup"] {
    let invalid = directory.appendingPathComponent(name + ".plan.retwin.json")
    precondition((try? Plan.open(invalid, engine: engine)) == nil)
}

let testAngle: Float = 0.63
let outline: [XZ] = [XZ(0,0), XZ(5,0), XZ(5,2), XZ(3,2), XZ(3,3.5), XZ(0,3.5), XZ(0,0)]
let world = outline.map { Placement.rotate($0, by: testAngle) + XZ(1.4,-2.1) }
var walls = [Wall]()
for (a,b) in zip(world, world.dropFirst()) {
    var track = WallTrack()
    for i in [0,0,1,2,3] {
        let observer = XZ(Float(i) * 0.25, 1)
        track.add(.init(observer: observer, a: a, b: b, range: 2, incidence: 0.8))
        if i < 2 { precondition(track.measurement == nil) }
    }
    guard let wall = track.measurement else { fatalError("Repeated observations missing") }
    precondition(wall.views == 4 && wall.scatter.isFinite)
    walls.append(wall)
}
let insufficient = try engine.propose(plan, walls: Array(walls.prefix(2)))
precondition(insufficient.state == "no-match" && insufficient.proposedCenter(plan.center, floorY: 0) == nil)
let match = try engine.propose(plan, walls: walls)
guard let pose = match.proposedCenter(plan.center, floorY: -1.65) else { fatalError(match.reason) }
let transform = pose.matrix(planCenter: plan.center)
for (point,expected) in zip(outline, world) {
    let actual = transform * SIMD4(point.x,0,point.y,1)
    precondition(simd_distance(expected, XZ(actual.x,actual.z)) < 0.00001 && actual.y == -1.65)
}
let manual = Placement(center: XZ(1,2), angle: 0.5 * .pi, floorY: 0)
let centered = manual.matrix(planCenter: plan.center) * SIMD4(plan.center.x,0,plan.center.y,1)
precondition(simd_distance(XZ(centered.x,centered.z), manual.center) < 0.00001)
var record = FieldRecord(placement: pose, plan: plan, matches: match.count)
guard let point = plan.nearestPoint(to: XZ(3.01,2), within: 0.3) else { fatalError("Point not found") }
precondition(plan.nearestPoint(to: XZ(1,1), within: 0.3) == nil)
precondition((try? record.record(point, miss: -1)) == nil)
let duplicate = try Plan.open(directory.appendingPathComponent("second.plan.retwin.json"), engine: engine)
precondition(duplicate.size == plan.size && duplicate.binding != plan.binding)
precondition((try? engine.report(duplicate, record)) == nil)
let duplicatePoint = duplicate.nearestPoint(to: point.position, within: 0.01)!
precondition((try? record.record(duplicatePoint, miss: 0)) == nil)
let before = record
try record.record(point, miss: 12.5)
let stopReason = record.stopReason
precondition(stopReason?.contains("Stop taping") == true && stopReason?.contains("12.5 mm") == true)
try record.record(point, miss: 0)
precondition(record.stopReason == stopReason)
precondition(record.marks.count == 2 && record.marks.first?.missMm == 12.5)
precondition(!before.stillCurrent(record, plan: plan))
precondition(!record.stillCurrent(record, plan: duplicate))
precondition(record.stillCurrent(record, plan: plan))
try engine.report(plan,record).write(to: directory.appendingPathComponent("match.report.retwin.json"))
let separate = FieldRecord(placement: manual, plan: plan, matches: 0)
precondition(separate.stopReason == nil && separate.marks.isEmpty)
precondition(!before.stillCurrent(separate, plan: plan))
let wrapped = FieldRecord(placement: Placement(center: .zero, angle: .pi * 1.5, floorY: 0), plan: plan, matches: 0)
precondition(abs(wrapped.angle + .pi / 2) < 0.0001)
try engine.report(plan,separate).write(to: directory.appendingPathComponent("manual.report.retwin.json"))
try record.record(.init(binding: plan.binding, lineId: "run", label: "", index: 23, position: .zero), miss: 2)
precondition((try? engine.report(plan,record)) == nil)
print("PASS • phone export, report and stale rejection, metric geometry, distinct views, abstention, \(match.count)-corner match, 1:1 pose and centered rotation")

// A measurement exactly at the limit is allowed. The very next representable
// value must stop this placement, including when a project requests 15 mm.
for (name, limit) in [("strict", 3.5), ("loose", 6.35)] {
    let project = try Plan.open(directory.appendingPathComponent(name + ".plan.retwin.json"), engine: engine)
    let selected = project.nearestPoint(to: .zero, within: 0.1)!
    var checked = FieldRecord(placement: manual, plan: project, matches: 0)
    precondition(checked.limitMm == limit)
    try checked.record(selected, miss: limit)
    precondition(checked.stopReason == nil)
    try checked.record(selected, miss: limit.nextUp)
    precondition(checked.stopReason != nil)
    try checked.record(selected, miss: 0)
    precondition(checked.stopReason != nil && checked.marks.map(\.missMm) == [limit, limit.nextUp, 0])
    _ = try engine.report(project, checked)
}
var full = before
for _ in 0..<499 { try full.record(point, miss: 0) }
precondition(full.stopReason == nil)
try full.record(point, miss: 0)
precondition(full.stopReason != nil && (try? full.record(point, miss: 1)) == nil)
precondition(full.marks.count == 500)
_ = try engine.report(plan, full)
print("PASS • target and 6.35 mm cap, exact boundaries, repeat zero cannot release stop, full report retained")

var live = FrameEvidence()
precondition(live.receive(captured: 1, newest: 1, now: 30, normal: true) == .settling)
precondition(live.receive(captured: 1.03, newest: 1.03, now: 30.03, normal: true) == .settling)
precondition(live.receive(captured: 1.06, newest: 1.06, now: 30.06, normal: true) == .ready)
precondition(live.current(now: 30.07, newest: 1.07))
precondition(!live.current(now: 30.08, newest: 1.5))
precondition(!live.current(now: 30.5, newest: 1.06))
for (captured,newest,now,normal) in [(1.09,1.09,30.09,false), (1.06,1.06,30.09,true),
    (1.03,1.07,30.09,true), (1.09,2,30.10,true), (1.8,1.8,30.10,true), (1.1,1.1,31,true)] {
    var interrupted = live
    precondition(interrupted.receive(captured: captured, newest: newest, now: now, normal: normal) == .lost)
    precondition(!interrupted.current(now: now, newest: newest))
    precondition(interrupted.receive(captured: 3, newest: 3, now: 32, normal: true) == .settling)
}
let floor = FloorObservation(id: UUID(), placement: pose, classified: true)
precondition(floor.agrees(id: floor.id, height: pose.floorY, classified: true, knownFloors: [], limit: plan.driftLimit))
precondition(!floor.agrees(id: UUID(), height: pose.floorY, classified: true, knownFloors: [], limit: plan.driftLimit))
precondition(!floor.agrees(id: floor.id, height: pose.floorY+0.01, classified: true, knownFloors: [], limit: plan.driftLimit))
precondition(!floor.agrees(id: floor.id, height: pose.floorY, classified: false, knownFloors: [], limit: plan.driftLimit))
let table = FloorObservation(id: UUID(), placement: manual, classified: false)
precondition(!table.agrees(id: table.id, height: 0, classified: false, knownFloors: [-0.75], limit: plan.driftLimit))
let wallID = UUID()
let job = ProposalEvidence(binding: plan.binding, floor: floor, walls: [wallID: walls[0]], requestedAt: 32)
precondition(!job.validResult(for: duplicate.binding, now: 32))
precondition(!job.validResult(for: plan.binding, now: 33))
let normal = Placement.rotate(XZ(0,1), by: testAngle)
precondition(job.supportsWall(wallID, normal: normal, center: world[0], limit: plan.driftLimit))
precondition(!job.supportsWall(wallID, normal: normal, center: world[0] + 0.02 * normal, limit: plan.driftLimit))
precondition(plan.agrees(rendered: transform, with: pose))
let shifted = Placement(center: pose.center + XZ(0.01,0), angle: pose.angle, floorY: pose.floorY)
let rotated = Placement(center: pose.center, angle: pose.angle + 0.01, floorY: pose.floorY)
precondition(!plan.agrees(rendered: transform, with: shifted))
precondition(!plan.agrees(rendered: transform, with: rotated))
print("PASS • stalled, out-of-order and limited camera, support changes, anchor drift, plan identity, repeats, stale solve and share")

// Exercise the exact native, marker-free acquisition path in world metres.
func checkMarkerless(_ plan: Plan) {
    let floorID = UUID(), otherID = UUID()
    func floorHit(_ p: XYZ, on plane: UUID = floorID) -> FloorAim.Hit { .init(plane: plane, position: p) }
    let centerPin = FloorBaseline.pin(XYZ(1,-1,2))
    let right = floorHit(XYZ(1,-1,4))
    func line(_ hit: FloorAim.Hit) -> FloorBaseline? {
        FloorBaseline(center: centerPin, plane: floorID, direction: hit)
    }
    precondition(line(floorHit(XYZ(1,-1,2.49))) == nil)
    precondition(line(floorHit(XYZ(1,-1,2.50))) != nil)
    precondition(line(floorHit(XYZ(1,-1,4), on: otherID)) == nil)
    precondition(line(floorHit(XYZ(1,-0.98,4))) == nil)
    guard let pinned = line(right) else { fatalError("Lost valid baseline") }
    let metric = pinned.placement.matrix(planCenter: plan.center)
    let edge = metric * SIMD4(plan.center.x + 1,0,plan.center.y,1)
    precondition(simd_distance(edge, SIMD4<Float>(1,-1,3,1)) < 0.00001)
    let tipPin = FloorBaseline.pin(right.position)
    let common = Placement(center: XZ(0.02,0), angle: 0.12, floorY: 0).matrix(planCenter: .zero)
    precondition(pinned.holds(center: common * centerPin, tip: common * tipPin, radius: 4))
    precondition(!pinned.holds(center: centerPin, tip: FloorBaseline.pin(XYZ(1,-1,4.025)), radius: 1))
    precondition(!pinned.holds(center: centerPin, tip: FloorBaseline.pin(XYZ(1.01,-1,4)), radius: 4))
    precondition(pinned.holds(center: centerPin, tip: FloorBaseline.pin(XYZ(1.003,-1,4)), radius: 4))
    // A 10 mm shift along the line doesn't change heading. A shared 20 mm
    // coordinate error also passes and is fully present in the placed guide.
    precondition(pinned.holds(center: centerPin, tip: FloorBaseline.pin(XYZ(1,-1,4.01)), radius: 4))
    let bias = FloorBaseline.pin(XYZ(0.02,0,0))
    precondition(pinned.holds(center: bias * centerPin, tip: bias * tipPin, radius: 4))
    precondition(abs(simd_distance(bias * edge,edge) - 0.02) < 0.00001)
    // A visible change after lock is caught by the separate rendered-pose
    // check. A bias already present during capture is invisible to both.
    precondition(!plan.agrees(rendered: bias * metric, with: pinned.placement))
    let biasedTip = floorHit(right.position + XYZ(0.02,0,0))
    let biased = FloorBaseline(center: bias * centerPin, plane: floorID, direction: biasedTip)!
    precondition(biased.holds(center: bias * centerPin, tip: bias * tipPin, radius: 4))
    precondition(plan.agrees(rendered: bias * metric, with: biased.placement))
    var still = FloorAim(), moving = FloorAim(), duplicates = FloorAim()
    for i in 0..<12 {
        let t = Double(i) / 30
        still.add(right, at: t)
        moving.add(floorHit(right.position + XYZ(Float(i) * 0.002,0,0)), at: t)
        duplicates.add(right, at: 0)
        if i < 9 { precondition(still.stable == nil) }
    }
    precondition(duplicates.stable == nil && moving.stable == nil)
    precondition(still.confirmed(by: right, at: 0.37) != nil)
    precondition(still.confirmed(by: right, at: 0.6) == nil)
    precondition(still.confirmed(by: floorHit(right.position, on: otherID), at: 0.37) == nil)
    precondition(still.confirmed(by: floorHit(XYZ(1.02,-1,4)), at: 0.37) == nil)
    var gapped = still
    gapped.add(right, at: 0.7)
    precondition(gapped.stable == nil)
    var changed = still
    changed.add(floorHit(right.position, on: otherID), at: 0.4)
    precondition(changed.stable == nil)
    still.add(nil, at: 0.4)
    precondition(still.stable == nil)

    // Paired trial, identical synthetic noise per treatment. No tracking error,
    // lens bias, hand motion, floor bias or independent physical survey involved.
    var seed: UInt64 = 20261211
    func jitter() -> Float {
        seed = seed &* 6364136223846793005 &+ 1442695040888963407
        return Float(seed >> 40) / 8388608 - 1
    }
    func noise() -> [XYZ] {
        (0..<12).map { i in
            XYZ(0.005 * jitter() + (i == 5 ? 0.045 : 0), 0.002 * jitter(), 0.005 * jitter())
        }
    }
    func sample(_ p: XYZ, _ offsets: [XYZ]) -> FloorAim.Hit {
        var aim = FloorAim()
        for (i,offset) in offsets.enumerated() { aim.add(floorHit(p + offset), at: Double(i) / 30) }
        guard let hit = aim.confirmed(by: floorHit(p + offsets.last!), at: 0.37) else {
            fatalError("A stationary trial was rejected")
        }
        return hit
    }
    var oneShot = [Float](), short = [Float](), long = [Float]()
    for trial in 0..<1000 {
        let heading = Float(trial) * (2 * Float.pi / 1000)
        let direction = XYZ(cos(heading),0,sin(heading))
        let a = XYZ(1,-1,2), b = a + direction * 2, c = a + direction * 0.6
        let aNoise = noise(), bNoise = noise()
        let filtered = sample(a,aNoise)
        func errorMM(_ origin: FloorAim.Hit, _ tip: FloorAim.Hit) -> Float {
            let anchor = FloorBaseline.pin(origin.position)
            guard let pair = FloorBaseline(center: anchor, plane: floorID, direction: tip) else {
                fatalError("A valid pair was rejected")
            }
            let target = SIMD4(plan.center.x + 3,0,plan.center.y,1)
            let placed = pair.placement.matrix(planCenter: plan.center) * target
            let truth = a + direction * 3
            return simd_distance(XZ(placed.x,placed.z), XZ(truth.x,truth.z)) * 1000
        }
        oneShot.append(errorMM(floorHit(a + aNoise[0]),floorHit(b + bNoise[0])))
        short.append(errorMM(filtered,sample(c,bNoise)))
        long.append(errorMM(filtered,sample(b,bNoise)))
    }
    let p95 = [oneShot,short,long].map { $0.sorted()[949] }
    precondition(p95[2] < p95[0] * 0.5 && p95[2] < p95[1] * 0.5)
    print(String(format: "PASS • 1,000 synthetic placements, horizontal p95 at 3 m • one hit per end (2 m) %.2f mm, filtered (0.6 m) %.2f mm, filtered (2 m) %.2f mm", p95[0],p95[1],p95[2]))
}
checkMarkerless(plan)

func checkMeasuredMarks(_ plan: Plan) throws {
    guard let supplied = plan.measuredMarks else { fatalError("Plan lacks shared mark coordinates") }
    precondition(supplied.span == 5 && !supplied.tall && supplied.a.x == 0 && supplied.b.x == 5)
    let plane = UUID()
    func hit(_ x: Float, _ z: Float = 0, _ y: Float = -1) -> FloorAim.Hit {
        .init(plane: plane, position: XYZ(x,y,z))
    }
    func wide(_ span: Float) -> MeasuredMarks {
        MeasuredMarks(a: .init(x: 0,z: 0), b: .init(x: span,z: 0), span: span, tall: false, clearance: 0)
    }
    precondition(!wide(0.499).valid(for: XZ(0.499,0.25)))
    let small = wide(0.5)
    precondition(small.valid(for: XZ(0.5,0)) && small.accepts(0.496) && !small.accepts(0.494))
    let a = hit(0), b = hit(3.048), marks = wide(3.048)
    func rejected(_ points: [FloorAim.Hit]) -> Bool { marks.fit(points, planCenter: .zero) == nil }
    precondition(rejected([a,b,a]))
    precondition(rejected([a,b,a,.init(plane: UUID(),position: b.position)]))
    let transverse = hit(3.048,0.030)
    precondition(marks.accepts(simd_distance(a.xz,transverse.xz)) && rejected([a,b,a,transverse]))
    precondition(rejected([a,b,hit(0.012,0,-0.99),b])) // 3D closure error > 15 mm
    // Only the long diagonal fails. Move it into each of the four comparisons.
    for reverseA in [false,true] {
        for reverseB in [false,true] {
            let aa = hit(-0.008), bb = hit(3.061), start = hit(3.054)
            precondition(rejected([reverseA ? aa : a, reverseB ? bb : start,
                                   reverseA ? a : aa, reverseB ? start : bb]))
        }
    }
    let fit = marks.fit([a,hit(3.054),hit(0.004),hit(3.060)], planCenter: .zero)!
    let matrix = fit.placement.matrix(planCenter: .zero)
    let first = matrix * SIMD4<Float>(0,0,0,1), last = matrix * SIMD4<Float>(3.048,0,0,1)
    precondition(abs(first.x - 0.0055) < 1e-6 && abs(last.x - 3.0535) < 1e-6)
    precondition(abs(simd_distance(first,last) - 3.048) < 1e-6)
    let tall = MeasuredMarks(a: .init(x: 2,z: -3), b: .init(x: 2,z: 1), span: 4, tall: true, clearance: 0.6)
    let center = XZ(0.4,-1)
    let turned = tall.fit([hit(5,6),hit(1,6),hit(5,6),hit(1,6)], planCenter: center)!
    precondition(simd_distance(turned.placement.center, XZ(3,4.4)) < 1e-6)
    let actual = turned.placement.matrix(planCenter: center) * SIMD4<Float>(2,0,1,1)
    precondition(simd_distance(actual, SIMD4<Float>(1,-1,6,1)) < 1e-5)
    let left = hit(supplied.a.x,supplied.a.z), right = hit(supplied.b.x,supplied.b.z)
    let placed = supplied.fit([left,right,left,right], planCenter: plan.center)!
    let record = FieldRecord(placement: placed.placement, plan: plan, matches: 0)
    precondition(record.count == 0 && record.method == "manual")
    _ = try engine.report(plan,record)
    print("PASS • shared A–B, two 3D returns, all four spans, transverse drift, symmetric 1:1 fit, outside tall plan, manual report")
}
try checkMeasuredMarks(plan)

func checkDiamonds() {
    // Same order as witnessIndices on the asymmetric shop field sheet.
    guard let imported = plan.lanes.first?.baseline?.spots else { fatalError("Missing shared checkpoints") }
    precondition(imported.map(\.xz) == [XZ(3,3.5),XZ(0,0)])
    precondition(imported.allSatisfy { plan.nearestPoint(to: $0.xz, within: 0.001) != nil })
    let spots = [MeasuredMarks.Point(x: -3,z: 1), .init(x: 1.25,z: 0.2)]
    precondition(CheckpointMesh([]).vertices.isEmpty)
    precondition(CheckpointMesh([spots[0]]).vertices.count == 8)
    let mesh = CheckpointMesh(spots)
    precondition(mesh.vertices.count == 24 && mesh.triangles.count == 144)
    for (ring,outer) in [Float(0.05),0.05,0.032].enumerated() {
        let center = spots[ring == 0 ? 0 : 1].xz
        let inner = outer - 0.007 * Float(2).squareRoot()
        for j in 0..<8 {
            let p = mesh.vertices[8 * ring + j]
            let radius = simd_distance(XZ(p.x,p.z),center)
            precondition(abs(radius - (j.isMultiple(of: 2) ? outer : inner)) < 0.000001)
        }
        // Triangles stay on a single side of the diamond and leave its center open.
        for i in stride(from: ring * 48, to: (ring + 1) * 48, by: 3) {
            let corners = mesh.triangles[i..<(i+3)].map { Int($0) / 2 - ring * 4 }
            precondition(corners.allSatisfy { (0..<4).contains($0) } && Set(corners).count == 2)
            precondition(corners.max()! - corners.min()! != 2)
        }
    }
    print("PASS • one and two open checkpoint diamonds at shared plan coordinates, 50/32 mm radii and 7 mm strokes")
}
checkDiamonds()
