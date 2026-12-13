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
let caution = try Plan.open(directory.appendingPathComponent("caution.plan.retwin.json"), engine: engine)
precondition(plan.reviewNote == nil && caution.reviewNote == "Source floor missing. Preview only.")
precondition(caution.vertices == plan.vertices && caution.physicalLimit == plan.physicalLimit)
print("PASS • source review warning survives web transfer without changing physical geometry or tolerance")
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
// A later complete bay must not win simply because the first bay lacks one corner.
let partial = walls.enumerated().map { i, wall in
    Wall(a: i == 0 ? wall.a + 0.1 * (wall.b - wall.a) : wall.a, b: wall.b,
         range: wall.range, incidence: wall.incidence, scatter: wall.scatter, views: wall.views)
}
let repeated = walls.map { wall in
    Wall(a: wall.a + XZ(8,0), b: wall.b + XZ(8,0), range: wall.range,
         incidence: wall.incidence, scatter: wall.scatter, views: wall.views)
}
let singleBay = try engine.propose(plan, walls: partial)
precondition(singleBay.state == "match" && singleBay.count == 5)
let competing = try engine.propose(plan, walls: partial + repeated)
precondition(competing.state == "ambiguous" && competing.proposedCenter(plan.center, floorY: 0) == nil)
let transform = pose.matrix(planCenter: plan.center)
for (point,expected) in zip(outline, world) {
    let actual = transform * SIMD4(point.x,0,point.y,1)
    precondition(simd_distance(expected, XZ(actual.x,actual.z)) < 0.00001 && actual.y == -1.65)
}
let manual = Placement(center: XZ(1,2), angle: 0.5 * .pi, floorY: 0)
let centered = manual.matrix(planCenter: plan.center) * SIMD4(plan.center.x,0,plan.center.y,1)
precondition(simd_distance(XZ(centered.x,centered.z), manual.center) < 0.00001)
// Use an off-center plan and nonzero world yaw to catch a mirrored projection
// or a forgotten plan origin. Only two walls were seen, even with a full floor.
let room = FieldRoom(placement: pose, planCenter: plan.center, floors: [Array(world.dropLast())],
                     walls: Array(walls.prefix(2)))!
precondition(room.floors.count == 1 && room.floors[0].count == 6 && room.walls.count == 2)
for (p, q) in zip(room.floors[0], outline) { precondition(simd_distance(p,q) < 1e-5) }
for (i,edge) in room.walls.enumerated() {
    precondition(edge.count == 2 && simd_distance(edge[0],outline[i]) < 1e-5 && simd_distance(edge[1],outline[i+1]) < 1e-5)
}
do {
    let invalid: [[XZ]] = [[], [.zero,.zero,.zero], [.zero,XZ(1,0),XZ(0,.nan)], [.zero,XZ(1,0),XZ(0,1100)],
                           Array(repeating: .zero, count: 2049)]
    precondition(FieldRoom(placement: manual, planCenter: plan.center, floors: invalid, walls: []) == nil)
    let partial = FieldRoom(placement: manual, planCenter: plan.center, floors: invalid, walls: [walls[0]])!
    precondition(partial.floors.isEmpty && partial.walls.count == 1)
    let repeated = Array(repeating: Array(world.dropLast()), count: 70)
    let capped = FieldRoom(placement: pose, planCenter: plan.center, floors: repeated,
                           walls: Array(repeating: walls[0], count: 200))!
    precondition(capped.floors.count == 64 && capped.walls.count == 192)
    let dense = (0..<2048).map { i -> XZ in
        let angle = Float(i) * .pi / 1024
        return XZ(cos(angle),sin(angle))
    }
    let bounded = FieldRoom(placement: pose, planCenter: plan.center,
                            floors: Array(repeating: dense, count: 5), walls: [walls[0]])!
    precondition(bounded.floors.map(\.count) == [2048,2048,2048])
}
var record = FieldRecord(placement: pose, plan: plan, matches: match.count, room: room)
let decoded = try JSONSerialization.jsonObject(with: JSONEncoder().encode(record)) as! [String:Any]
let drawing = decoded["room"] as! [String:[[[Double]]]]
precondition(drawing.count == 2 && drawing["floors"]?[0].count == 6 && drawing["walls"]?[1][1].count == 2)
print("PASS • iOS room drawing inverse yaw, plan offset, partial walls, bounded polygon and point counts")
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
try record.record(.init(binding: plan.binding, rollID: plan.rollID, lineId: "run", label: "", index: 23, position: .zero), miss: 2)
precondition((try? engine.report(plan,record)) == nil)
print("PASS • phone export, report and stale rejection, metric geometry, distinct views, abstention, \(match.count)-corner match, 1:1 pose and centered rotation")

do {
    let original = plan.currentRoll!
    let choices = plan.tapes
    precondition(original.id == "" && original.model == "scotchblue")
    precondition(choices.widths(for: original).contains(0.0475))
    precondition(choices.models.filter { $0.model == "scotchblue" }.count == 1)
    let cloth = choices.selection(model: "pro-gaff", current: original)
    precondition(cloth.width == 0.048)
    let narrow = choices.selection(model: cloth.model, current: cloth, width: 0.024)
    guard let ink = choices.colors(for: narrow).first(where: { $0.colorName == "Fluorescent Yellow" })
    else { fatalError("Expected Pro Gaff color missing") }
    let changed = try plan.replacingTape(with: ink.id, engine: engine)
    precondition(changed.binding == plan.binding && changed.text == plan.text)
    precondition(changed.center == plan.center && changed.size == plan.size)
    precondition(changed.currentRoll == ink && changed.lanes[0].width == 0.024)
    precondition(changed.lanes[0].pts == plan.lanes[0].pts && changed.vertices != plan.vertices)
    precondition(changed.inks == [ink.color])
    let route = TapeRoute(changed)
    precondition(route.runs.map(\.id) == TapeRoute(plan).runs.map(\.id))
    precondition(route.runs[0].width == 0.024 && route.runs[0].color == ink.color)
    guard let displayed = changed.displayedPose(transform, locked: pose) else { fatalError("Lock lost") }
    precondition(simd_distance(displayed.center, pose.center) < 0.00001 && abs(displayed.angle-pose.angle) < 0.00001)
    var shifted = transform
    shifted.columns.3.x += 0.002
    precondition(abs(changed.displayedPose(shifted, locked: pose)!.center.x - pose.center.x - 0.002) < 1e-5)
    shifted.columns.3.z += 0.02
    precondition(changed.displayedPose(shifted, locked: pose) == nil)
    var revised = before.replacingTape(from: plan, to: changed)!
    precondition(revised.room?.floors == room.floors && revised.room?.walls == room.walls)
    precondition(revised.x == before.x && revised.z == before.z && revised.angle == before.angle)
    precondition(revised.count == before.count && revised.method == before.method && revised.floorY == before.floorY)
    precondition(!before.belongs(to: changed) && !revised.belongs(to: plan))
    precondition((try? revised.record(point, miss: 1)) == nil)
    precondition((try? engine.report(changed, before)) == nil)
    precondition(record.replacingTape(from: plan, to: changed) == nil)
    precondition(revised.replacingTape(from: changed, to: duplicate) == nil)
    precondition(!before.stillCurrent(revised, plan: changed))
    try revised.record(changed.nearestPoint(to: point.position, within: 0.01)!, miss: 1.25)
    try engine.report(changed, revised).write(to: directory.appendingPathComponent("retaped.report.retwin.json"))
    let restored = try changed.replacingTape(with: "", engine: engine)
    precondition(restored.vertices == plan.vertices && restored.inks == plan.inks)
    precondition(restored.currentRoll?.width == 0.0475)
    var back = revised.replacingTape(from: changed, to: restored)!
    try back.record(point, miss: 2.5)
    precondition(back.marks.map(\.rollId) == [ink.id, ""])
    precondition(back.marks.map(\.missMm) == [1.25, 2.5])
    precondition(!revised.stillCurrent(back, plan: restored))
    precondition(back.x == before.x && back.z == before.z && back.angle == before.angle)
    try engine.report(restored, back).write(to: directory.appendingPathComponent("restored.report.retwin.json"))
    precondition((try? changed.replacingTape(with: "unknown", engine: engine)) == nil)
    precondition(sides.currentRoll == nil)
    precondition((try? sides.replacingTape(with: ink.id, engine: engine)) == nil)
    print("PASS • locked roll change, tracked transform, sight geometry, measured restore, evidence separation and mixed-plan refusal")
}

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
do {
    func observed(_ views: Int, range: Float = 2) -> WallTrack {
        var track = WallTrack()
        for i in 0..<views {
            track.add(.init(observer: XZ(Float(i) * 0.25, 1), a: XZ(0,0), b: XZ(2,0), range: range, incidence: 0.8))
        }
        return track
    }
    var tracks = Dictionary(uniqueKeysWithValues: (0..<41).map { _ in (UUID(), observed(3)) })
    let keys = Array(tracks.keys)
    let used = Dictionary(uniqueKeysWithValues: keys.prefix(40).map { ($0, tracks[$0]!.sharedWall!) })
    let snapshot = ProposalEvidence(binding: plan.binding, floor: floor, walls: used, requestedAt: 32, omittedWalls: [keys[40]])
    tracks[keys[40]] = observed(4, range: 1)
    let extra = UUID()
    tracks[extra] = observed(2)
    precondition(!snapshot.expanded(in: tracks))
    tracks[extra] = observed(3, range: 21)
    precondition(!snapshot.expanded(in: tracks))
    tracks[extra] = observed(3)
    precondition(snapshot.expanded(in: tracks))
    let grid = ProposalEvidence(binding: plan.binding, floor: floor, walls: [:], requestedAt: 32)
    precondition(!grid.expanded(in: tracks))
    print("PASS • new supported wall invalidates a shared preview, stable 40-wall cap and repeated bay abstention")
}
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

func checkRoomSuggestions(_ plan: Plan) {
    var world = simd_float4x4(simd_quatf(angle: -0.6, axis: XYZ(1,0,0)))
    world.columns.3 = SIMD4(1.1,1.6,-2.9,1)
    let lens = CameraLens(world: world,
                          lens: simd_float3x3(columns: (XYZ(1100,0,0), XYZ(0,1092,0), XYZ(959,544,1))),
                          size: XZ(1920,1080))
    for p in [XZ(15,10), XZ(1800,790), XZ(769.3,108.7)] {
        let q = lens.unproject(p,depth: 2.4)
        precondition(simd_distance(lens.image(q)!,p) < 0.001)
    }
    precondition(lens.image(XYZ(1.1,1.6,-2.9)) == nil)
    precondition(Surface.intersect(XYZ(1,2,3),XYZ(0,-1,0),floorY: -1) == XZ(1,3))
    precondition(Surface.intersect(XYZ(1,2,3),XYZ(0,-0.04,1),floorY: -1) == nil)
    precondition(Surface.intersect(XYZ(1,2,3),XYZ(0,1,0),floorY: -1) == nil)
    let wall = Wall(a: XZ(-2,-1.1), b: XZ(2,-1.1), range: 2, incidence: 1, scatter: 3, views: 5)
    let pose = Placement(center: .zero, angle: 0, floorY: -1.1)
    let rec = Surface.alignment(angle: .pi/2 + 0.08,center: .zero,walls: [wall],capture: 0.10)
    precondition(abs(rec! - .pi/2) < 1e-5)
    precondition(Surface.alignment(angle: 0.26,center: .zero,walls: [wall],capture: 0.10) == nil)
    precondition(Surface.alignment(angle: 0.01,center: XZ(7,5),walls: [wall],capture: 0.10) == nil)
    let size = XZ(3,2.5)
    precondition(Surface.obstruction(pose: pose,size: size,walls: [wall],raised: []) != nil)
    let dense = [XZ(0.4,-0.9),XZ(0.36,-0.9),XZ(0.4,-0.82),XZ(0.32,-0.82)]
    precondition(Surface.obstruction(pose: pose,size: size,walls: [],raised: dense) != nil)
    precondition(Surface.obstruction(pose: pose,size: size,walls: [],raised: Array(dense.prefix(2))) == nil)
    let suggestion = Surface.alternative(pose, size: size, walls: [wall], raised: []) { $0.y > 0 }
    precondition(suggestion!.y > 0.19)
    let alternative = Placement(center: suggestion!,angle: pose.angle,floorY: pose.floorY)
    precondition(Surface.obstruction(pose: alternative, size: size, walls: [wall], raised: []) == nil)
    precondition(Surface.alternative(pose,size: size,walls: [wall],raised: []) { _ in false } == nil)
    let basis = alternative.matrix(planCenter: plan.center)
    let a = basis * SIMD4<Float>(5,0,0,1), b = basis * SIMD4<Float>(0,0,0,1)
    precondition(abs(simd_distance(a,b) - 5) < 0.00001)
    print("PASS • camera projection, shallow-ray refusal, wall orientation, depth clusters, supported free-space alternative, rigid scale")
}
checkRoomSuggestions(plan)

func checkTapeSensor(_ plan: Plan, _ sides: Plan) {
    let route = TapeRoute(plan)
    precondition(route.runs.count == 1)
    let run = route.runs[0]
    precondition(run.color != nil && !plan.inks.isEmpty)
    let nearest = route.nearest(XZ(3,0))!
    precondition(abs(nearest.gap-0.0475/2) < 0.0001)
    let line = run.profile(at: nearest.station)!
    precondition(abs(line.center.x-3) < 0.0001 && abs(line.center.y-0.0475/2) < 0.0001)
    precondition(run.profile(at: 0.001) == nil && run.profile(at: run.distance[1]) == nil)
    precondition(run.nearbyProfile(run.distance[1]) != nil)
    let sideRoutes = TapeRoute(sides)
    for (index, offset) in [Float(-0.012),0.012,0,0.012,-0.012].enumerated() {
        let sample = sideRoutes.runs[index].profile(at: 0.5)!
        precondition(abs(sample.center.y-offset) < 0.00001)
    }
    let blue = XYZ(60,196,95), gray = XYZ(146,128,128)
    func artificial(width: Float, angle: Float) -> TapeRoute.Profile {
        TapeRoute.Profile(id: "actual", center: XZ(0.25,0.31), along: XZ(cos(angle),sin(angle)),
                          width: width, color: XYZ(24,83,202))
    }
    var worst: Float = 0
    var count = 0
    for width: Float in [0.024,0.048,0.075,0.10] {
        for angle: Float in [0,0.8,2.63,-0.9] {
            let p = artificial(width: width, angle: angle)
            for mm: Float in [-21.5,-12,-4,0,3,9,18.3,26] {
                let expected = mm/1000
                let offset = TapeDetector.offset(p) { x in
                    let d = simd_dot(x-p.center,p.normal) - expected
                    let stock = abs(d) < width/2 ? blue : gray
                    let texture = 4 * sin(213 * x.x + 56 * x.y)
                    return stock + XYZ(texture, 0.3 * texture, 0)
                }
                guard let offset else { fatalError("Missing stripe \(width), \(angle), \(mm)") }
                worst = max(worst,abs(offset-expected))
                count += 1
            }
        }
    }
    precondition(worst < 0.0021)
    let p = artificial(width: 0.024, angle: 0)
    func strip(_ x: XZ, _ d: Float) -> Bool { abs(x.y-p.center.y-d) < 0.012 }
    precondition(TapeDetector.offset(p) { _ in nil } == nil)
    precondition(TapeDetector.offset(p) { _ in gray } == nil)
    precondition(TapeDetector.offset(p) { x in x.y < p.center.y ? blue : gray } == nil)
    precondition(TapeDetector.offset(p) { x in abs(x.y-p.center.y) <= 0.024 ? blue : gray } == nil)
    precondition(TapeDetector.offset(p) { x in strip(x,0) ? XYZ(90,98,187) : gray } == nil)
    precondition(TapeDetector.offset(p) { x in (strip(x,-0.020) || strip(x,0.020)) ? blue : gray } == nil)
    precondition(TapeDetector.offset(p) { x in strip(x,0) && x.x > p.center.x ? blue : gray } == nil)
    func sample(_ seconds: Double, _ travel: Float, _ miss: Float = 0.01) -> TapeHistory.Sample {
        TapeHistory.Sample(line: p,offset: miss,time: seconds,camera: XZ(travel,-0.5))
    }
    var history = TapeHistory()
    precondition(history.add(sample(1,0)) == nil)
    precondition(history.add(sample(1.2,0)) == nil)
    precondition(history.add(sample(1.4,0)) == nil)
    precondition(history.add(sample(1.4,0.12)) == nil)
    precondition(history.add(sample(1.5,0.1,-0.012)) == nil)
    precondition(history.add(sample(1.6,0.12)) == nil) // incompatible last sample
    precondition(history.add(sample(1.7,0.15)) == nil)
    precondition(history.add(sample(1.8,0.22)) == 0.01)
    precondition(history.add(sample(2.2,0.32)) == nil) // short capture gap
    precondition(history.add(sample(2.3,0.38)) == nil)
    history.reset() // blocked view or missing edges
    precondition(history.add(sample(2.4,0.45)) == nil)
    precondition(history.add(sample(2.5,0.51)) == nil)
    precondition(history.add(sample(2.6,0.57)) == 0.01)
    precondition(history.add(sample(5.3,0.62)) == nil)
    print(String(format: "PASS • %d synthetic YCbCr profiles on four tape widths, max localization error %.2f mm. Wrong hue, width, doubled stripe, partial evidence and stale views rejected",count,1000 * worst))
}
checkTapeSensor(plan, sides)

var seenFloor = ObstacleMap()
let posts = [XZ(1,1),XZ(1.14,1),XZ(1,1.15), XZ(1.14,1.15)]
precondition(seenFloor.add(posts + posts,time: 4).isEmpty)
precondition(seenFloor.add(posts,time: 4.03).isEmpty)
precondition(seenFloor.add(posts,time: 4.2).count == 4)
precondition(seenFloor.add([],time: 6).count == 4)
precondition(seenFloor.add([],time: 8.3).isEmpty)
print("PASS • repeated depth returns, duplicate-frame refusal, memory while panning, expiry")

// Optional locally held field exports. Nothing is uploaded or written back.
for path in CommandLine.arguments.dropFirst(3) {
    let export = try Plan.open(URL(fileURLWithPath: path), engine: engine)
    let floor = TapeRoute(export)
    precondition(!floor.runs.isEmpty)
    var scanned = 0, nearby = 0, total = 0
    for run in floor.runs {
        let samples = max(1,Int(ceil(run.length / 0.025)))
        for j in 0..<samples {
            let station = (Float(j)+0.5) / Float(samples) * run.length
            total += 1
            if run.profile(at: station) != nil { scanned += 1 } else if run.nearbyProfile(station) != nil { nearby += 1 }
        }
    }
    print("PASS • \(URL(fileURLWithPath:path).lastPathComponent) • \(floor.runs.count) floor strips. \(scanned) of \(total) sample positions support a probe, \(nearby) more provide a nearby hint. Geometry only.")
}

// A single 1 m repeat with four subdivisions. Rebasing the plane must not
// move a visible intersection or change its spacing on a real floor.
do {
    let grid = FloorGridBasis(origin: XZ(1.2,-1.1), heading: 0.43)
    precondition(FloorGridBasis.divisions == 4)
    let patch: [XYZ] = [.zero, XYZ(1,0,0), XYZ(0,0,1), XYZ(1,0,1)]
    precondition(FloorGridBasis.faces(patch, [0,1,2, 2,3,1]) == [0,2,1, 2,3,1])
    precondition(FloorGridBasis.faces(patch, [0,1,4]) == nil)
    precondition(FloorGridBasis.faces(patch, [0,1]) == nil)
    precondition(FloorGridBasis.faces(patch, [0,-1,1]) == nil)
    for uv in [XZ(0,0), XZ(0.25,0), XZ(-2,0.5), XZ(1.75,-1.25)] {
        let p = grid.origin + Placement.rotate(uv, by: grid.heading)
        let world = SIMD4(p.x, Float(-1.4), p.y, 1)
        for yaw: Float in [0.3, -1.4, .pi] {
            let frame = Placement(center: XZ(-3,0.41), angle: yaw, floorY: world.y).matrix(planCenter: .zero)
            let local = frame.inverse * world
            let actual = grid.textureCoordinates(XYZ(local.x,local.y,local.z), on: frame)
            precondition(simd_distance(actual,uv) < 0.000005)
        }
    }
    precondition(FloorGridBasis.opacity(elapsed: 0, reducedMotion: false) == 0)
    precondition(FloorGridBasis.opacity(elapsed: 0.16, reducedMotion: false) == 0.5)
    precondition(FloorGridBasis.opacity(elapsed: 2, reducedMotion: false) == 1)
    precondition(FloorGridBasis.opacity(elapsed: 0, reducedMotion: true) == 1)
    print("PASS • world grid scale, rebased plane coordinates, acquisition fade and reduced motion")
}

do {
    let axes = FloorGridBasis(origin: XZ(0.013,-0.052), heading: 0.37)
    let area = [XZ(-6,-6),XZ(6,-6),XZ(6,6),XZ(-6,6)]
    func point(_ x: Float,_ z: Float) -> XZ { axes.origin + Placement.rotate(XZ(x,z),by: axes.heading) }
    func target(_ p: XZ, _ angle: Float = 0) -> Placement { Placement(center: p, angle: angle, floorY: -1.57) }
    let grid = GridSnap(grid: axes,size: XZ(1,2),floor: area,walls: [],raised: [],observer: .zero)
    guard let first = grid.resolve(target(point(0.04,-0.02),0.14)) else { fatalError("No grid snap") }
    precondition(first.pose.floorY == -1.57 && !first.keyed)
    precondition(simd_distance(first.pose.center,axes.origin) < 1e-5 && abs(first.pose.angle-axes.heading) < 1e-5)
    for i in -200...200 {
        let angle = Float(i) * 0.361
        let desired = target(point(Float(i) * 0.0085,sin(angle)), angle)
        guard let snapped = grid.resolve(desired) else { fatalError("Open floor snap missing") }
        let uv = Placement.rotate(snapped.pose.center-axes.origin,by: -axes.heading) * 4
        precondition(abs(uv.x-uv.x.rounded()) < 1e-5 && abs(uv.y-uv.y.rounded()) < 1e-5)
        precondition(abs((snapped.pose.angle-axes.heading).remainder(dividingBy: .pi/2)) < 0.00001)
        precondition(simd_distance(snapped.pose.center,desired.center) < 0.177)
    }
    for drift: Float in [-0.002,0.002] {
        let shaky = target(point(0.125+drift,0),axes.heading + .pi/4+drift)
        precondition(grid.resolve(shaky,keeping: first) == first)
    }
    let stepped = grid.resolve(target(point(0.18,0),axes.heading + 0.9),keeping:first)!
    precondition(simd_distance(stepped.pose.center,point(0.25,0)) < 1e-5)
    precondition(abs(stepped.pose.angle-axes.heading - .pi/2) < 1e-5)
    print("PASS • 401 rigid grid snaps in world space, translation and quarter-turn hysteresis")

    let base = FloorGridBasis(origin: .zero,heading: 0)
    let size = XZ(1.5,1.6)
    func site(_ walls: [Wall] = [], floor: [XZ]? = nil, raised: [XZ] = []) -> GridSnap {
        GridSnap(grid: base,size:size,floor:floor ?? area,walls:walls,raised:raised,observer:XZ(0,2))
    }
    func wall(_ z: Float, _ views: Int = 4) -> Wall {
        Wall(a: XZ(-10,z),b: XZ(8,z),range: 2,incidence: 0.85,scatter: 4,views: views)
    }
    let room = site([wall(-0.91)])
    let aimed = target(XZ(0.03,-0.01))
    let keyed = room.resolve(aimed)!
    precondition(keyed.keyed && abs(keyed.pose.center.y + 0.03) < 1e-5 && room.blocker(keyed.pose) == nil)
    precondition(abs(keyed.pose.center.x) < 1e-5)
    precondition(!site([wall(-0.91,1)]).resolve(aimed)!.keyed)
    precondition(!site().keyHeld(keyed))
    precondition(site([wall(-0.908)]).resolve(aimed,keeping:keyed) == keyed)
    precondition(!site([wall(-0.85)]).keyHeld(keyed))
    var resized = room
    resized.size.y += 0.06
    precondition(!resized.keyHeld(keyed))
    precondition(resized.keyHeld(keyed, referenceSize: size) && resized.blocker(keyed.pose) == nil)
    resized.size.y += 0.04
    precondition(resized.blocker(keyed.pose) != nil)
    precondition(!site([wall(-0.85)]).keyHeld(keyed, referenceSize: size))
    let blocked = site([wall(-0.24,1)])
    let alternative = blocked.resolve(aimed)!
    precondition(blocked.blocker(aimed) != nil && blocked.blocker(alternative.pose) == nil)
    precondition(alternative.pose.center.y > 0.59 && !alternative.keyed)
    precondition(blocked.resolve(target(XZ(0,-3)),keeping:alternative) == nil)
    precondition(GridSnap.crossing(from: XZ(-901,0.049),to: XZ(934,0.049),pose:target(.zero),half:XZ(0.003,0.05)) != nil)
    let post = site(raised:[XZ(0.61,0),XZ(0.63,0.1),XZ(0.62,0.2),XZ(0.72,0.15)])
    precondition(post.blocker(aimed) != nil && post.blocker(post.resolve(aimed)!.pose) == nil)
    var table = site()
    table.elevated = [[XZ(-2,-2),XZ(-2,2),XZ(2,2),XZ(2,-2)]]
    precondition(table.resolve(aimed) == nil)
    table.elevated = [[XZ(0.71,0.3),XZ(0.71,0.4),XZ(1,0.4),XZ(1,0.3)]]
    precondition(table.blocker(aimed) != nil && table.blocker(table.resolve(aimed)!.pose) == nil)
    print("PASS • camera-only elevated plane interior and edge intrusion")
    let bay = site(floor:[XZ(-2,-2), XZ(2,-2), XZ(2,2), XZ(0.6,2), XZ(0.6,0.3), XZ(0.48,0.3), XZ(0.48,2), XZ(-2,2)])
    precondition(bay.supportsCenter(aimed.center) && !bay.supported(aimed))
    precondition(bay.supported(bay.resolve(aimed)!.pose))
    let small = site(floor:[XZ(-0.35,-0.35),XZ(0.35,-0.35),XZ(0.35,0.35),XZ(-0.35,0.35)])
    precondition(small.resolve(aimed) == nil && small.resolve(aimed, preview:true) != nil)
    precondition(plan.occupiedSize.x >= plan.size.x && plan.occupiedSize.y >= plan.size.y)
    print("PASS • multi-view wall clearance, lost keys, wall crossings, depth clusters, concave support and blocked moves")
}

// The LiDAR room model: a synthetic 4 m × 5 m room, built from mesh chunks
// the way ARKit delivers them, with a table, a hole in the floor mesh and a
// wall split across two chunks.
do {
    let level: Float = -1.4
    let floorKind: UInt8 = 2, wallKind: UInt8 = 1, tableKind: UInt8 = 4
    func chunk(_ quads: [[XYZ]], kind: UInt8, id: UUID = UUID()) -> MeshChunk {
        var vertices = [XYZ](), faces = [SIMD3<UInt32>]()
        for q in quads {
            let n = UInt32(vertices.count)
            vertices += q
            faces += [SIMD3(n, n + 1, n + 2), SIMD3(n, n + 2, n + 3)]
        }
        return MeshChunk(id: id, vertices: vertices, faces: faces, kinds: Array(repeating: kind, count: faces.count))
    }
    func tiles(_ x0: Float, _ z0: Float, _ x1: Float, _ z1: Float, y: Float, skip: (XZ) -> Bool = { _ in false }) -> [[XYZ]] {
        var out = [[XYZ]]()
        var x = x0
        while x < x1 - 1e-4 {
            var z = z0
            while z < z1 - 1e-4 {
                let a = min(x + 0.25, x1), b = min(z + 0.25, z1)
                if !skip(XZ((x + a) / 2, (z + b) / 2)) { out.append([XYZ(x, y, z), XYZ(a, y, z), XYZ(a, y, b), XYZ(x, y, b)]) }
                z += 0.25
            }
            x += 0.25
        }
        return out
    }
    func panels(_ a: XZ, _ b: XZ) -> [[XYZ]] {
        let n = max(1, Int((simd_distance(a, b) / 0.5).rounded(.up)))
        return (0..<n).map { i in
            let p = a + (b - a) * (Float(i) / Float(n)), q = a + (b - a) * (Float(i + 1) / Float(n))
            return [XYZ(p.x, level, p.y), XYZ(q.x, level, q.y), XYZ(q.x, level + 2.4, q.y), XYZ(p.x, level + 2.4, p.y)]
        }
    }
    func pose(_ x: Float, _ z: Float) -> Placement { Placement(center: XZ(x, z), angle: 0, floorY: level) }
    let hole = { (p: XZ) in p.x > 3 && p.x < 3.5 && p.y > 1 && p.y < 1.5 }
    var model = RoomModel(floor: RoomFloor(y: level, center: XZ(2, 2.5)))
    let floorID = UUID(), tableID = UUID()
    model.replace(chunk(tiles(0, 0, 4, 5, y: level + 0.004, skip: hole), kind: floorKind, id: floorID))
    model.replace(chunk(tiles(1, 2, 2, 3, y: level + 0.75), kind: tableKind, id: tableID))
    let corners = [XZ(0, 0), XZ(4, 0), XZ(4, 5), XZ(0, 5)]
    model.replace(chunk(panels(XZ(0, 0), XZ(2, 0)), kind: wallKind))
    model.replace(chunk(panels(XZ(2, 0), XZ(4, 0)), kind: wallKind))
    for i in 1..<4 { model.replace(chunk(panels(corners[i], corners[(i + 1) % 4]), kind: wallKind)) }
    model.refreshWalls()
    precondition(model.chunkCount == 7 && abs(model.floorArea - 19.75) < 0.01)

    let half = XZ(0.3, 0.3)
    precondition(model.blocker(pose(1.5, 2.5), half: half) != nil)
    precondition(model.blocker(pose(2.8, 3.5), half: half) == nil && model.covers(pose(2.8, 3.5), half: half))
    precondition(model.blocker(pose(3.85, 2.5), half: half) != nil)
    precondition(model.isFloor(XZ(1.5, 2.5)) && model.isFloor(XZ(2.8, 3.5)) && !model.isFloor(XZ(3.25, 1.25)))
    precondition(!model.covers(pose(3.25, 1.25), half: XZ(0.1, 0.1)))
    precondition(model.covers(pose(3.25, 1.25), half: XZ(0.1, 0.1)) { _ in true })
    precondition(!model.covers(pose(2.8, 3.5), half: XZ(3, 3)))
    print("PASS • room model floor cells, unknown hole, table and wall blockers")

    // A slanted wall base below 0.09 m never reaches into the clearance.
    let base = RoomModel.band([XYZ(0, level, 1), XYZ(0.1, level, 1), XYZ(0, level + 0.2, 1)],
                              low: level + RoomModel.low, high: level + RoomModel.high)
    precondition(base.count >= 3 && base.allSatisfy { $0.x <= 0.0551 })

    precondition(model.walls.count == 4)
    precondition(model.walls.contains { w in
        abs(w.a.y) < 0.01 && abs(w.b.y) < 0.01 && abs(simd_distance(w.a, w.b) - 4) < 0.01 && w.views == 1
    })
    for (i, a) in corners.enumerated() {
        let b = corners[(i + 1) % 4]
        precondition(model.walls.contains { w in
            (simd_distance(w.a, a) < 0.01 && simd_distance(w.b, b) < 0.01) ||
                (simd_distance(w.a, b) < 0.01 && simd_distance(w.b, a) < 0.01)
        })
    }
    let plane = Wall(a: XZ(0, 0.02), b: XZ(4, 0.02), range: 2, incidence: 0.8, scatter: 4, views: 4)
    precondition(RoomModel.adding(model.walls, to: [plane]).count == 4)
    print("PASS • room model walls merged across chunks and deduplicated against plane walls")

    let outlines = model.floorOutlines(around: XZ(2.8, 3.5))
    precondition(outlines.count == 1 && outlines[0].count == 4)
    for c in corners { precondition(outlines[0].contains { simd_distance($0, c) < 1e-4 }) }
    let saved = FieldRoom(placement: Placement(center: XZ(2, 2.5), angle: 0, floorY: level), planCenter: XZ(2, 2.5),
                          floors: outlines, walls: model.walls)!
    precondition(saved.floors.count == 1 && saved.walls.count == 4)
    print("PASS • room model floor outline keeps the outer edge and fits the saved room")

    // The floor plane or the mesh supports a snap. The mesh table still blocks it.
    let axes = FloorGridBasis(origin: .zero, heading: 0)
    let meshOnly = GridSnap(grid: axes, size: XZ(0.5, 0.5), floor: [], walls: model.walls, raised: [],
                            observer: XZ(2.8, 3.5), mesh: model)
    guard let clear = meshOnly.resolve(pose(1.5, 2.5)) else { fatalError("No snap beside the table") }
    precondition(meshOnly.blocker(clear.pose) == nil && meshOnly.supported(clear.pose))
    precondition(simd_distance(clear.pose.center, XZ(1.5, 2.5)) <= 1.05)
    let planeless = GridSnap(grid: axes, size: XZ(0.5, 0.5), floor: [], walls: [], raised: [], observer: XZ(2.8, 3.5))
    precondition(planeless.resolve(pose(2.8, 3.5)) == nil)
    // Unknown floor never supports a snap: no footprint may reach into the hole.
    precondition(meshOnly.resolve(pose(3.25, 1.25)).map {
        abs($0.pose.center.x - 3.25) >= 0.5 || abs($0.pose.center.y - 1.25) >= 0.5
    } ?? true)
    print("PASS • grid snaps use mesh support, mesh blockers and plane fallback")

    // An update replaces only its own chunk. A removal clears it.
    model.replace(chunk(tiles(2.5, 3.5, 3.5, 4.5, y: level + 0.75), kind: tableKind, id: tableID))
    precondition(model.blocker(pose(1.5, 2.5), half: half) == nil && model.blocker(pose(3, 4), half: half) != nil)
    model.remove(tableID)
    precondition(model.blocker(pose(3, 4), half: half) == nil && model.chunkCount == 6)
    model.replace(chunk(tiles(0, 0, 4, 5, y: level + 0.004), kind: floorKind, id: floorID))
    precondition(model.isFloor(XZ(3.25, 1.25)) && abs(model.floorArea - 20) < 0.01)
    model.remove(floorID)
    precondition(model.floorArea == 0 && !model.isFloor(XZ(2, 2)))
    // A face in a different class, or at a raised height, is never floor.
    model.replace(chunk(tiles(0, 0, 1, 1, y: level + 0.004), kind: tableKind))
    model.replace(chunk(tiles(1, 1, 2, 2, y: level + 0.05), kind: floorKind))
    precondition(model.floorArea == 0)
    print("PASS • room model chunk updates and removals")

    // Caps: a 40 m floor keeps 20 m × 20 m, and at most 512 chunks.
    var big = RoomModel(floor: RoomFloor(y: 0, center: .zero))
    big.replace(chunk(tiles(-20, -20, 20, 20, y: 0), kind: floorKind))
    let side = Float(2 * RoomModel.reach + 1) * RoomModel.cell
    precondition(big.floorArea <= side * side + 0.001 && big.floorArea > 390)
    precondition(!big.covers(Placement(center: XZ(10.2, 0), angle: 0, floorY: 0), half: XZ(0.2, 0.2)))
    for _ in 0..<600 { big.replace(chunk(tiles(0, 0, 0.25, 0.25, y: 0), kind: floorKind)) }
    precondition(big.chunkCount == RoomModel.chunkLimit)
    let invalid = MeshChunk(id: UUID(), vertices: [XYZ(0, 0, 0), XYZ(1, 0, 0), XYZ(0, 0, .nan)],
                            faces: [SIMD3(0, 1, 2), SIMD3(0, 1, 9)], kinds: [])
    var guarded = RoomModel(floor: RoomFloor(y: 0, center: .zero))
    guarded.replace(invalid)
    precondition(guarded.chunkCount == 0 && guarded.floorArea == 0)
    print("PASS • room model caps, invalid vertices and out-of-range faces")
}
