import Foundation
import simd

/// Positions are AR world metres, with +Y up. Consistent crosshair samples
/// suppress hand jitter. They cannot diagnose a bias in the entire AR map.
struct FloorAim {
    struct Hit {
        let plane: UUID
        let position: XYZ
        var xz: XZ { XZ(position.x, position.z) }
    }

    private var samples = [(hit: Hit, time: TimeInterval)]()
    private(set) var stable: Hit?
    private static let radius: Float = 0.012

    mutating func add(_ hit: Hit?, at time: TimeInterval) {
        guard let hit, time.isFinite, simd_length_squared(hit.position).isFinite else {
            self = FloorAim()
            return
        }
        if let previous = samples.last {
            guard time > previous.time else { return }
            if hit.plane != previous.hit.plane || time - previous.time > 0.15 {
                samples.removeAll(keepingCapacity: true)
            } else if time - previous.time < 0.030 {
                return
            }
        }
        stable = nil
        samples.append((hit,time))
        samples.removeAll { time - $0.time > 0.55 }
        if samples.count > 12 { samples.removeFirst() }
        guard let first = samples.first, samples.count >= 8, time - first.time >= 0.30 else { return }

        // Reject isolated hits before averaging. The crosshair must still be
        // over the cluster and a slow pan must not count as a stationary aim.
        func middle(_ axis: Int) -> Float {
            let sorted = samples.map { $0.hit.position[axis] }.sorted()
            return (sorted[(sorted.count - 1) / 2] + sorted[sorted.count / 2]) / 2
        }
        let median = XYZ(middle(0), middle(1), middle(2))
        let close = samples.filter { simd_distance($0.hit.position, median) <= Self.radius }
        guard close.count >= 8, let start = close.first, close.last?.time == time,
              time - start.time >= 0.22 else { return }
        let early = close.prefix(3).reduce(XYZ.zero) { $0 + $1.hit.position } / 3
        let late = close.suffix(3).reduce(XYZ.zero) { $0 + $1.hit.position } / 3
        guard simd_distance(early,late) <= Self.radius else { return }
        let mean = close.reduce(XYZ.zero) { $0 + $1.hit.position } / Float(close.count)
        stable = Hit(plane: hit.plane, position: mean)
    }

    /// At button press, cross-check the filtered point against a fresh ray.
    func confirmed(by hit: Hit?, at time: TimeInterval) -> Hit? {
        guard let stable, let hit, hit.plane == stable.plane, let last = samples.last,
              time >= last.time, time - last.time < 0.15,
              simd_distance(hit.position, stable.position) <= Self.radius else { return nil }
        return stable
    }
}

/// The quick method places the plan center, then aims along plan +X.
/// Measured marks use this pair for drift checks and a separate rigid fit.
struct FloorBaseline {
    let placement: Placement
    let span: Float
    private let localTip: XYZ
    private let measured: MeasuredMarks?
    private static let levelLimit: Float = 0.015

    static func pin(_ p: XYZ) -> simd_float4x4 {
        var matrix = matrix_identity_float4x4
        matrix.columns.3 = SIMD4(p,1)
        return matrix
    }

    init?(center: simd_float4x4, plane: UUID, direction: FloorAim.Hit, measured: MeasuredMarks? = nil) {
        let p = center.columns.3
        let dx = direction.position.x - p.x, dz = direction.position.z - p.z
        let length = hypot(dx,dz)
        guard direction.plane == plane, length.isFinite, measured?.accepts(length) ?? (length >= 0.50),
              abs(direction.position.y - p.y) <= Self.levelLimit else { return nil }
        self.measured = measured
        placement = Placement(center: XZ(p.x,p.z), angle: atan2(dz,dx),
                              floorY: (p.y + direction.position.y) / 2)
        span = length
        let relative = center.inverse * SIMD4(direction.position,1)
        localTip = XYZ(relative.x,relative.y,relative.z)
    }

    /// Compare the two pins in their local frame. The chord of the two
    /// heading vectors gives displacement at the furthest guide. A common
    /// map correction or bias is invisible to this relative check.
    func holds(center: simd_float4x4, tip: simd_float4x4, radius: Float) -> Bool {
        let relative = center.inverse * tip.columns.3
        let current = XYZ(relative.x,relative.y,relative.z)
        guard simd_distance(current,localTip) <= 0.020, radius.isFinite, radius >= 0 else { return false }
        if let measured {
            let dx = tip.columns.3.x - center.columns.3.x, dz = tip.columns.3.z - center.columns.3.z
            guard measured.accepts(hypot(dx,dz)), simd_distance(current,localTip) <= measured.limit,
                  abs(tip.columns.3.y - center.columns.3.y) <= Self.levelLimit else { return false }
        }
        let before = simd_normalize(XZ(localTip.x,localTip.z))
        let after = simd_normalize(XZ(current.x,current.z))
        return simd_distance(before,after) * radius <= 0.012
    }
}

/// Exact endpoints chosen by the web field sheet. Their midpoint may lie
/// anywhere across the layout, including beyond its bounding rectangle.
struct MeasuredMarks: Decodable {
    struct Point: Decodable {
        let x, z: Float
        var xz: XZ { XZ(x,z) }
    }
    let a, b: Point
    let span: Float
    let tall: Bool
    let clearance: Float
    var spots: [Point]?
    var limit: Float { min(0.015, span * 0.01) }

    func valid(for size: XZ) -> Bool {
        let expected = tall ? XZ(0,span) : XZ(span,0)
        return span >= 0.5 && span.isFinite && clearance.isFinite && clearance >= 0 &&
            abs(max(size.x,size.y) - span) < 0.0015 && simd_distance(b.xz - a.xz, expected) < 0.0005
    }

    var setup: String {
        fieldFormat(tall ? "Use a tape measure to mark A and B %.0f mm apart, top to bottom." :
                           "Use a tape measure to mark A and B %.0f mm apart, left to right.", span * 1000)
    }

    func extent(center: XZ, size: XZ) -> String {
        let offset = tall ? a.x - center.x : a.z - center.y
        let half = (tall ? size.x : size.y) / 2
        if clearance > 0 {
            return fieldFormat(tall ? "The outline starts %.0f mm left of the line." :
                                      "The outline starts %.0f mm above the line.", clearance * 1000)
        }
        if half < 0.0005 { return fieldText("The layout follows the line.") }
        return fieldFormat(tall ? "Allow %.0f mm left and %.0f mm right." : "Allow %.0f mm above and %.0f mm below.",
                           max(0,half + offset) * 1000, max(0,half - offset) * 1000)
    }

    func accepts(_ length: Float) -> Bool {
        span >= 0.5 && abs(length - span) <= limit
    }

    struct Fit {
        let placement: Placement
        let worstSpanError: Float
        let closure: Float
    }

    /// Alternating A, B, A, B checks all four A–B combinations and both
    /// independent returns. Span alone misses sideways motion at either end.
    func issue(after prior: [FloorAim.Hit], adding hit: FloorAim.Hit) -> String? {
        guard prior.count < 4, simd_length_squared(hit.position).isFinite else { return fieldText("Start the marks again.") }
        let mark = prior.count.isMultiple(of: 2) ? "A" : "B"
        for (i,p) in prior.enumerated() {
            guard p.plane == hit.plane, abs(hit.position.y - p.position.y) <= 0.015 else {
                return fieldText("Use the same level floor for both marks.")
            }
            if (i + prior.count).isMultiple(of: 2) {
                let miss = simd_distance(p.position,hit.position)
                if miss > limit {
                    if miss > 0.15 { return fieldFormat("Return to the original mark %@.", mark) }
                    return fieldFormat("%.0f mm from %@. Aim again or restart.", miss * 1000, mark)
                }
            } else {
                let length = simd_distance(hit.xz,p.xz)
                if !accepts(length) {
                    let delta = length - span
                    if abs(delta) > 0.15 { return fieldFormat("Move to mark %@ and aim at its center.", mark) }
                    return fieldFormat(delta > 0 ? "A–B reads %.0f mm long. Recheck %@." :
                                                   "A–B reads %.0f mm short. Recheck %@.", abs(delta) * 1000, mark)
                }
            }
        }
        return nil
    }

    /// Give the two observed endpoint means equal weight. Any remaining span
    /// mismatch splits evenly between the marks. Scale stays exactly 1:1.
    func fit(_ hits: [FloorAim.Hit], planCenter: XZ) -> Fit? {
        guard hits.count == 4 else { return nil }
        for i in hits.indices where issue(after: Array(hits.prefix(i)), adding: hits[i]) != nil { return nil }
        let meanA = (hits[0].xz + hits[2].xz) / 2, meanB = (hits[1].xz + hits[3].xz) / 2
        let observed = meanB - meanA, design = b.xz - a.xz
        guard accepts(simd_length(observed)), accepts(simd_length(design)) else { return nil }
        let yaw = atan2(design.x * observed.y - design.y * observed.x, simd_dot(design,observed))
        let midpoint = (meanA + meanB) / 2
        let center = midpoint + Placement.rotate(planCenter - (a.xz + b.xz) / 2, by: yaw)
        let level = hits.reduce(Float.zero) { $0 + $1.position.y } / 4
        let closure = max(simd_distance(hits[0].position,hits[2].position),
                          simd_distance(hits[1].position,hits[3].position))
        var worst: Float = 0
        for i in [0,2] {
            for j in [1,3] { worst = max(worst, abs(simd_distance(hits[i].xz,hits[j].xz) - span)) }
        }
        return Fit(placement: Placement(center: center, angle: yaw, floorY: level),
                   worstSpanError: worst, closure: closure)
    }
}
