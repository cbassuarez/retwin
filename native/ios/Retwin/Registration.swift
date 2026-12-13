import Foundation
import JavaScriptCore
import simd

typealias XZ = SIMD2<Float>
typealias XYZ = SIMD3<Float>

struct Placement: Equatable {
    let center: XZ
    let angle: Float
    let floorY: Float

    static func rotate(_ p: XZ, by a: Float) -> XZ {
        XZ(cos(a) * p.x - sin(a) * p.y, sin(a) * p.x + cos(a) * p.y)
    }

    // The web solver uses a positive two-dimensional rotation in X,Z.
    // In a right-handed, Y-up frame this is a negative rotation around Y.
    func matrix(planCenter: XZ) -> simd_float4x4 {
        let origin = center - Self.rotate(planCenter, by: angle)
        var transform = simd_float4x4(simd_quatf(angle: -angle, axis: XYZ(0, 1, 0)))
        transform.columns.3 = SIMD4(origin.x, floorY, origin.y, 1)
        return transform
    }
}

struct Match: Decodable {
    let state, reason: String
    let count: Int
    let errorMm, x, z, angle: Float

    func proposedCenter(_ point: XZ, floorY: Float) -> Placement? {
        guard state == "match", (3...32).contains(count), (0...50).contains(errorMm),
              [x,z,angle,floorY].allSatisfy({ $0.isFinite && abs($0) < 1000 }) else { return nil }
        return Placement(center: XZ(x,z) + Placement.rotate(point, by: angle), angle: angle, floorY: floorY)
    }
}

/// Hollow symbols in plan coordinates. Separate geometry leaves the actual
/// tape, measurement targets, placement bounds and report unchanged.
struct CheckpointMesh {
    private(set) var vertices = [XYZ]()
    private(set) var triangles = [UInt32]()

    init(_ spots: [MeasuredMarks.Point]) {
        guard spots.count <= 2, spots.allSatisfy({ abs($0.x) < 1000 && abs($0.z) < 1000 }) else { return }
        for (index,spot) in spots.enumerated() {
            for ring in 0...index {
                let outer: Float = ring == 0 ? 0.050 : 0.032
                // A 7 mm stroke perpendicular to the diamond's 45° edge.
                let inner = outer - 0.007 * Float(2).squareRoot()
                let base = UInt32(vertices.count)
                for axis in [XZ(1,0), XZ(0,1), XZ(-1,0), XZ(0,-1)] {
                    for r in [outer,inner] {
                        let p = spot.xz + r * axis
                        vertices.append(XYZ(p.x,0.0005,p.y)) // clear the floor tape
                    }
                }
                for i in 0..<4 {
                    let a = base + UInt32(2 * i), b = base + UInt32(2 * ((i + 1) % 4))
                    triangles += [a,a+1,b, b,a+1,b+1, b,a+1,a, b+1,a+1,b]
                }
            }
        }
    }
}

/// Widths are in meters. The empty ID restores the exact exported roll,
/// including a caliper measurement that differs from the nominal product.
struct TapeChoices: Decodable {
    struct Roll: Decodable, Identifiable, Equatable {
        let id, brand, name, colorName: String
        var model: String
        let width: Double
        let color: XYZ
        let preferred: Bool
    }
    let units: String
    private(set) var options: [Roll]

    mutating func groupOriginal() {
        guard let original = options.first, original.id.isEmpty, !original.brand.isEmpty,
              let model = options.dropFirst().first(where: { $0.brand == original.brand && $0.name == original.name })
        else { return }
        // Preserve the issued ID and exact width, but don't show a duplicate
        // product row or swatch if this is already a standard variant.
        options.removeAll { !$0.id.isEmpty && $0.model == model.model && $0.width == original.width &&
            $0.color == original.color && $0.colorName == original.colorName }
        options[0].model = model.model
    }

    var models: [Roll] {
        var seen = Set<String>()
        return options.filter { seen.insert($0.model).inserted }
    }

    func widths(for roll: Roll) -> [Double] {
        Set(options.filter { $0.model == roll.model }.map(\.width)).sorted()
    }

    func colors(for roll: Roll) -> [Roll] {
        options.filter { $0.model == roll.model && $0.width == roll.width }
    }

    func selection(model: String, current: Roll, width: Double? = nil) -> Roll {
        let candidates = options.filter { $0.model == model }
        let target = width ?? current.width
        guard let closest = candidates.min(by: { abs($0.width-target) < abs($1.width-target) }) else { return current }
        let choices = colors(for: closest)
        return choices.first(where: { $0.colorName == current.colorName }) ??
            choices.first(where: \.preferred) ?? closest
    }
}

struct Plan {
    let text: String
    let binding: String
    let rollID: String
    let tapes: TapeChoices
    var currentRoll: TapeChoices.Roll? { tapes.options.first { $0.id == rollID } }
    // Keep measured misses at the same precision as the web report. Only the
    // RealityKit transform comparison needs a single-precision threshold.
    let physicalLimit: Double
    var driftLimit: Float { Float(physicalLimit) }
    let name: String
    let center: XZ
    let size: XZ
    // A sided strip can project past its centerline. Include both physical
    // edges and all joins in the conservative placement envelope.
    let occupiedSize: XZ
    let lanes: [Lane]
    var lineCount: Int { lanes.count }
    // An imported note is advisory. It can only add a warning.
    var reviewNote: String? { lanes.first?.reviewNote }
    var measuredMarks: MeasuredMarks? {
        guard let marks = lanes.first?.baseline, marks.valid(for: size) else { return nil }
        return marks
    }
    let inks: [XYZ]
    let materials: [UInt32]
    let vertices: [XYZ]
    let triangles: [UInt32]

    enum Problem: LocalizedError {
        case invalid, oversized, engine, report
        var errorDescription: String? {
            switch self {
            case .invalid: fieldText("Choose an exported .plan.retwin.json with floor lines. Check the revision or export again.")
            case .oversized: fieldText("This preview opens plans up to 8 MB and 100,000 line points. Simplify on the computer.")
            case .report: fieldText("This placement could not be exported. Check the plan and measured marks.")
            case .engine: fieldText("The bundled registration engine is unavailable. Rebuild the companion with registration.js.")
            }
        }
    }

    private struct Document: Decodable {
        struct Attributes: Decodable { let name: String }
        struct Properties<T: Decodable>: Decodable { let properties: T }
        struct Site: Decodable { let floorToCenter: Float }
        struct Tolerance: Decodable { let green: Double }
        struct Key: Decodable { let tolerance: Tolerance }
        struct Features: Decodable { let site: Properties<Site>; let key: Properties<Key> }
        let attributes: Attributes
        let features: Features
    }

    struct Lane: Decodable, Identifiable {
        let id, label, plane, side: String
        let pts: [XYZ]
        let band: [[XYZ]]
        let width: Float
        let baseline: MeasuredMarks?
        let color: XYZ?
        let reviewNote: String?
    }
    struct Point: Equatable {
        let id = UUID()
        let binding, rollID: String
        let lineId, label: String
        let index: Int
        let position: XZ
    }

    func nearestPoint(to position: XZ, within limit: Float) -> Point? {
        var nearest: Point?
        var distance = limit
        for lane in lanes where lane.plane == "floor" {
            for (index, p) in lane.pts.enumerated() {
                let xz = XZ(p.x,p.z)
                let gap = simd_distance(position, xz)
                guard gap < distance else { continue }
                nearest = Point(binding: binding, rollID: rollID, lineId: lane.id, label: lane.label, index: index, position: xz)
                distance = gap
            }
        }
        return nearest
    }

    // Batch the exact web lane boundaries. Inset the white stripe into the tape
    // so its outside edge is the reference. Center it on centered runs.
    init(_ data: Data, engine: Registration) throws {
        guard data.count <= Self.maxBytes else { throw Problem.oversized }
        guard let text = String(data: data, encoding: .utf8),
              let doc = try? JSONDecoder().decode(Document.self, from: data) else { throw Problem.invalid }
        try self.init(text: text, binding: engine.planBinding(text), name: doc.attributes.name,
                      height: doc.features.site.properties.floorToCenter,
                      limit: doc.features.key.properties.tolerance.green,
                      lanes: engine.lanes(text, rollID: ""), tapes: engine.tapes(text), rollID: "")
    }

    /// Regenerate the physical bands only. The original file, job identity,
    /// dimensions and layout coordinates stay authoritative.
    func replacingTape(with rollID: String, engine: Registration) throws -> Plan {
        guard let roll = tapes.options.first(where: { $0.id == rollID }) else { throw Problem.invalid }
        let next = try engine.lanes(text, rollID: rollID)
        guard lanes.count == next.count, zip(lanes,next).allSatisfy({ old,new in
            old.id == new.id && old.pts == new.pts && old.side == new.side && old.plane == new.plane &&
                abs(new.width - Float(roll.width)) < 1e-6 && new.color == roll.color
        }) else { throw Problem.invalid }
        return try Plan(text: text, binding: binding, name: name, height: height, limit: physicalLimit,
                        lanes: next, tapes: tapes, rollID: rollID)
    }

    private let height: Float
    private init(text: String, binding: String, name: String, height: Float, limit: Double,
                 lanes: [Lane], tapes: TapeChoices, rollID: String) throws {
        guard !lanes.isEmpty, Set(lanes.map(\.id)).count == lanes.count else { throw Problem.invalid }
        guard lanes.reduce(0, { $0 + $1.pts.count }) <= 100_000 else { throw Problem.oversized }
        guard height > 0, height < 1000, limit.isFinite, limit > 0 else { throw Problem.invalid }
        var inks = [XYZ]()
        var vertices = [XYZ](), triangles = [UInt32](), materials = [UInt32]()
        var minimum = XZ(repeating: .infinity), maximum = XZ(repeating: -.infinity)
        for lane in lanes {
            guard !lane.id.isEmpty, lane.pts.count >= 2, lane.band.count == 2,
                  lane.band.allSatisfy({ $0.count == lane.pts.count }),
                  lane.width > 0, lane.width <= 1 else { throw Problem.invalid }
            let color = lane.color ?? XYZ(0,89,189)
            guard color.x >= 0, color.y >= 0, color.z >= 0, color.x <= 255, color.y <= 255, color.z <= 255 else { throw Problem.invalid }
            if !inks.contains(color) { inks.append(color) }
            // The reference stripe is material zero. Share each stock across runs.
            let ink = UInt32(inks.firstIndex(of: color)! + 1)
            let floor = lane.plane == "floor"
            guard !floor || lane.pts.allSatisfy({ abs($0.y + height) < 0.0001 }) else { throw Problem.invalid }
            func point(_ p: XYZ) -> XYZ { XYZ(p.x, floor ? 0 : p.y + height, p.z) }
            let stripe = min(0.25, 0.004 / lane.width)
            let center = lane.side == "center"
            let stops: [Float] = center ? [0, 0.5 - stripe/2, 0.5 + stripe/2, 1] : [0, stripe, 1]
            let stride = UInt32(stops.count)
            for (index, p) in lane.pts.enumerated() {
                if floor {
                    minimum = simd_min(minimum, XZ(p.x,p.z))
                    maximum = simd_max(maximum, XZ(p.x,p.z))
                }
                let a = point(lane.band[0][index]), b = point(lane.band[1][index])
                let row = UInt32(vertices.count)
                for t in stops { vertices.append(a + (b - a) * t) }
                guard index > 0 else { continue }
                for j in 0..<(stride - 1) {
                    let i = row - stride + j, k = row + j
                    triangles += [i,i+1,k, i+1,k+1,k, k,i+1,i, k,k+1,i+1]
                    let reference = j == (center ? 1 : 0)
                    materials.append(contentsOf: repeatElement(reference ? 0 : ink, count: 4))
                }
            }
        }
        guard !vertices.isEmpty, simd_length(maximum - minimum) > 0.0001 else { throw Problem.invalid }
        self.text = text
        self.binding = binding
        physicalLimit = min(limit, 0.00635)
        self.name = name
        self.height = height
        self.tapes = tapes
        self.rollID = rollID
        center = (minimum + maximum) * 0.5
        size = maximum - minimum
        let origin = center
        occupiedSize = vertices.reduce(size) { extent,p in
            simd_max(extent, 2 * simd_abs(XZ(p.x,p.z) - origin))
        }
        self.lanes = lanes
        self.vertices = vertices
        self.triangles = triangles
        self.inks = inks
        self.materials = materials
    }

    static let maxBytes = 8 * 1024 * 1024
    static func open(_ url: URL, engine: Registration) throws -> Plan {
        guard url.isFileURL, url.lastPathComponent.lowercased().hasSuffix(".plan.retwin.json") else { throw Problem.invalid }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        return try Plan(handle.read(upToCount: maxBytes + 1) ?? Data(), engine: engine)
    }
}

struct Wall: Encodable {
    let a, b: XZ
    let range, incidence, scatter: Float
    let views: Int
}

struct WallTrack {
    struct Sample {
        let observer, a, b: XZ
        let range, incidence: Float
    }
    private var history = [Sample]()

    mutating func add(_ view: Sample) {
        // Count separated camera positions on actual anchor updates only.
        guard simd_distance(view.a, view.b) > 0.25, view.incidence > 0.05,
              history.allSatisfy({ simd_distance($0.observer, view.observer) >= 0.15 }) else { return }
        history.append(view)
        if history.count > 12 { history.removeFirst() }
    }

    var measurement: Wall? {
        guard let latest = history.last, history.count >= 3 else { return nil }
        // Plane extents grow as more wall comes into view. Measure lateral drift
        // at the two current endpoints rather than treating that growth as jitter.
        func spread(_ p: XZ) -> Float {
            let distances = history.map { h in
                let axis = simd_normalize(h.b - h.a)
                return simd_dot(XZ(-axis.y,axis.x), p - h.a)
            }
            let mean = distances.reduce(0,+) / Float(distances.count)
            return 1000 * sqrt(distances.reduce(0) { $0 + ($1 - mean) * ($1 - mean) } / Float(distances.count - 1))
        }
        return Wall(a: latest.a, b: latest.b, range: latest.range, incidence: latest.incidence,
                    scatter: max(spread(latest.a), spread(latest.b)), views: history.count)
    }
}

/// Only the locally bundled engine is evaluated. JSON goes through call arguments.
final class Registration {
    private let bridge: JSValue
    init(script: URL? = Bundle.main.url(forResource: "registration", withExtension: "js")) throws {
        guard let script, let context = JSContext(), let source = try? String(contentsOf: script, encoding: .utf8)
            else { throw Plan.Problem.engine }
        context.evaluateScript(source)
        guard context.exception == nil, let api = context.objectForKeyedSubscript("RetwinRegistration"),
              api.hasProperty("planBinding"), api.hasProperty("nativeLanes"), api.hasProperty("nativeTapeOptions"),
              api.hasProperty("nativeReport"), api.hasProperty("recommend") else { throw Plan.Problem.engine }
        bridge = api
    }

    func planBinding(_ text: String) throws -> String {
        guard let value = bridge.invokeMethod("planBinding", withArguments: [text]), value.isString,
              let binding = value.toString(), !binding.isEmpty else { throw Plan.Problem.invalid }
        return binding
    }

    func tapes(_ text: String) throws -> TapeChoices {
        guard let result = bridge.invokeMethod("nativeTapeOptions", withArguments: [text])?.toString(),
              var choices = try? JSONDecoder().decode(TapeChoices.self, from: Data(result.utf8)),
              choices.options.isEmpty || choices.options.first?.id == "",
              Set(choices.options.map(\.id)).count == choices.options.count
        else { throw Plan.Problem.invalid }
        choices.groupOriginal()
        return choices
    }

    func lanes(_ text: String, rollID: String) throws -> [Plan.Lane] {
        guard let result = bridge.invokeMethod("nativeLanes", withArguments: [text, rollID])?.toString(),
              let lanes = try? JSONDecoder().decode([Plan.Lane].self, from: Data(result.utf8))
        else { throw Plan.Problem.invalid }
        return lanes
    }

    func report(_ plan: Plan, _ record: FieldRecord) throws -> Data {
        let payload = String(decoding: try JSONEncoder().encode(record), as: UTF8.self)
        guard record.belongs(to: plan),
              let value = bridge.invokeMethod("nativeReport", withArguments: [plan.text, payload, record.binding, plan.rollID]),
              value.isString, let result = value.toString(), !result.isEmpty else { throw Plan.Problem.report }
        return Data(result.utf8)
    }

    func propose(_ plan: Plan, walls: [Wall]) throws -> Match {
        let observations = String(decoding: try JSONEncoder().encode(["walls": walls]), as: UTF8.self)
        guard let result = bridge.invokeMethod("recommend", withArguments: [plan.text, observations])?.toString()
            else { throw Plan.Problem.engine }
        return try JSONDecoder().decode(Match.self, from: Data(result.utf8))
    }
}

/// The observed room is a drawing backdrop. Store only plan-space X/Z geometry,
/// never the AR world map, camera path, plane IDs or an inferred perimeter.
struct FieldRoom: Encodable {
    let floors, walls: [[XZ]]

    init?(placement: Placement, planCenter: XZ, floors worldFloors: [[XZ]], walls worldWalls: [Wall]) {
        func project(_ p: XZ) -> XZ {
            planCenter + Placement.rotate(p - placement.center, by: -placement.angle)
        }
        func valid(_ p: XZ) -> Bool { abs(p.x) <= 1000 && abs(p.y) <= 1000 }
        var edges = [[XZ]](), patches = [[XZ]]()
        for wall in worldWalls {
            let a = project(wall.a), b = project(wall.b)
            guard valid(a), valid(b), simd_distance(a,b) > 0.05 else { continue }
            edges.append([a,b])
            if edges.count == 192 { break }
        }
        var remaining = 8192 - edges.count * 2
        for vertices in worldFloors {
            // Keep polygons whole. Truncating one would draw a new closing edge.
            guard (3...2048).contains(vertices.count), vertices.count <= remaining else { continue }
            let polygon = vertices.map(project)
            guard polygon.allSatisfy(valid) else { continue }
            let origin = polygon[0]
            var area: Float = 0
            for i in 2..<polygon.count {
                let a = polygon[i-1] - origin, b = polygon[i] - origin
                area += a.x * b.y - b.x * a.y
            }
            guard abs(area) > 1e-6 else { continue }
            patches.append(polygon)
            remaining -= polygon.count
            if patches.count == 64 || remaining < 3 { break }
        }
        guard !edges.isEmpty || !patches.isEmpty else { return nil }
        floors = patches
        walls = edges
    }
}

/// Native observations have no predicted radius and never count as browser checks.
struct FieldRecord: Encodable {
    // Keep these local. A return is bound to what was confirmed, not whichever
    // file is open when the share sheet finishes preparing.
    private enum CodingKeys: String, CodingKey { case platform, x, z, angle, floorY, method, count, marks, room }
    private(set) var id = UUID()
    let binding: String
    private(set) var rollID: String
    private let source: String
    let limitMm: Double
    struct Mark: Encodable {
        let lineId: String
        let index: Int
        let missMm: Double
        // This ID refers to the stock in use at the time of measurement.
        let rollId: String
    }
    let platform = "ios"
    let room: FieldRoom?
    let x, z, angle, floorY: Float
    let method: String
    let count: Int
    private(set) var marks = [Mark]()

    // A later zero cannot undo an earlier miss. An observation can stop
    // placement, but none of these observations can certify it.
    var stopReason: String? {
        if let miss = marks.first(where: { $0.missMm > limitMm }) {
            return fieldFormat("Stop taping. The recorded miss of %@ mm exceeds %@ mm. Correct the layout and check the reference marks.",
                               fieldDecimal(miss.missMm), fieldDecimal(limitMm))
        }
        if marks.count >= 500 {
            return fieldText("Stop taping. The report has reached 500 measurements. Save it before continuing.")
        }
        return nil
    }

    init(placement: Placement, plan: Plan, matches: Int, room: FieldRoom? = nil) {
        self.room = room
        binding = plan.binding
        rollID = plan.rollID
        source = plan.text
        limitMm = plan.physicalLimit * 1000
        let origin = placement.matrix(planCenter: plan.center).columns.3
        x = origin.x
        z = origin.z
        floorY = origin.y
        angle = atan2(sin(placement.angle), cos(placement.angle))
        method = matches >= 3 ? "match" : "manual"
        count = matches >= 3 ? matches : 0
    }

    func belongs(to plan: Plan) -> Bool {
        binding == plan.binding && rollID == plan.rollID && source.utf8.elementsEqual(plan.text.utf8)
    }

    func replacingTape(from current: Plan, to next: Plan) -> Self? {
        guard stopReason == nil, belongs(to: current), current.rollID != next.rollID else { return nil }
        // Preserve every recorded measurement and the exact confirmed transform.
        // A share prepared for the old roll cannot represent this revision.
        var revised = self
        revised.rollID = next.rollID
        revised.id = UUID()
        return revised.belongs(to: next) ? revised : nil
    }

    func stillCurrent(_ current: FieldRecord?, plan: Plan?) -> Bool {
        guard let current, let plan else { return false }
        return current.id == id && current.marks.count == marks.count && belongs(to: plan)
    }

    mutating func record(_ point: Plan.Point, miss: Double) throws {
        guard point.binding == binding, point.rollID == rollID, miss.isFinite, (0...1_000_000).contains(miss),
              marks.count < 500 else { throw Plan.Problem.report }
        // Repeating a measurement never deletes a previous miss.
        marks.append(Mark(lineId: point.lineId, index: point.index, missMm: miss, rollId: rollID))
    }
}
