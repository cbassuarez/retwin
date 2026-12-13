import Foundation
import simd

/// A snap solves a rigid pose. It never changes the scale, drawing or camera
/// calibration. Carry the original grid basis through dragging and recovery.
struct GridSnap {
    struct Choice: Equatable {
        let pose: Placement
        let keyed: Bool
    }
    let grid: FloorGridBasis
    var size: XZ
    let floor: [XZ] // actual boundary in world X/Z, not the plane extent
    let walls: [Wall]
    let raised: [XZ]
    let observer: XZ
    var elevated: [[XZ]] = []
    /// The LiDAR room model, when the phone has one at this floor height.
    /// Either the floor plane or the room model can support a placement.
    /// Every source of obstacles can block one.
    var mesh: RoomModel?
    private var step: Float { 1 / Float(FloorGridBasis.divisions) }
    private let clearance: Float = 0.08
    private let quarter = Float.pi / 2

    /// Slab clipping rather than sampled points. This also detects a long wall
    /// crossing a tiny footprint or clipping only the last millimeter of a corner.
    static func crossing(from a: XZ, to b: XZ, pose: Placement, half: XZ) -> XZ? {
        let start = Placement.rotate(a - pose.center, by: -pose.angle)
        let delta = Placement.rotate(b - a, by: -pose.angle)
        var enter: Float = 0, exit: Float = 1
        for i in 0...1 {
            if abs(delta[i]) < 1e-7 {
                if abs(start[i]) > half[i] { return nil }
                continue
            }
            let t1 = (-half[i] - start[i]) / delta[i]
            let t2 = (half[i] - start[i]) / delta[i]
            enter = max(enter, min(t1, t2))
            exit = min(exit, max(t1, t2))
            if enter > exit { return nil }
        }
        return a + (b - a) * ((enter + exit) * 0.5)
    }

    func supportsCenter(_ p: XZ) -> Bool { contains(p, in: floor) || mesh?.isFloor(p) == true }

    private func contains(_ p: XZ, in polygon: [XZ]) -> Bool {
        guard polygon.count >= 3 else { return false }
        var inside = false
        var a = polygon[polygon.count-1]
        for b in polygon {
            if (a.y > p.y) != (b.y > p.y),
               p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x { inside.toggle() }
            a = b
        }
        return inside
    }

    /// Center inside and no boundary crossing implies support for the whole
    /// envelope, including a concave notch that misses all four corners.
    func supported(_ pose: Placement) -> Bool {
        if planeSupports(pose) { return true }
        guard let mesh else { return false }
        return mesh.covers(pose, half: size * 0.5) { contains($0, in: floor) }
    }

    private func planeSupports(_ pose: Placement) -> Bool {
        guard contains(pose.center, in: floor) else { return false }
        let half = size * 0.5
        var a = floor[floor.count-1]
        for b in floor {
            if Self.crossing(from: a, to: b, pose: pose, half: half) != nil { return false }
            a = b
        }
        return true
    }

    func blocker(_ pose: Placement) -> XZ? {
        // Tables and other raised planes can be observed without depth.
        // Check the interior, too, in case the whole job fits on a tabletop.
        let half = size * 0.5 + XZ(repeating: 0.04)
        for patch in elevated where patch.count >= 3 {
            if contains(pose.center, in: patch) { return pose.center }
            var a = patch[patch.count-1]
            for b in patch {
                if let hit = Self.crossing(from: a, to: b, pose: pose, half: half) { return hit }
                a = b
            }
        }
        if let hit = Surface.obstruction(pose: pose, size: size, walls: walls, raised: raised) { return hit }
        return mesh?.blocker(pose, half: half)
    }

    /// Forbid jumping to an otherwise clear cell across an observed partition.
    private func separated(_ a: XZ, _ b: XZ) -> Bool {
        let v = b - a
        if simd_length_squared(v) < 1e-8 { return false }
        let path = Placement(center: (a+b)/2, angle: atan2(v.y,v.x), floorY: 0)
        let half = XZ(simd_length(v)/2, 0.01)
        return walls.contains { Self.crossing(from: $0.a, to: $0.b, pose: path, half: half) != nil }
    }

    private func heading(_ requested: Float, around axis: Float, keeping current: Choice?) -> Float {
        // Retain the current quarter turn until intent clears a 5° dead band.
        if let angle = current?.pose.angle,
           abs(Surface.wrap(requested - angle)) < quarter * 0.555,
           abs((angle - axis).remainder(dividingBy: quarter)) < 0.002 { return angle }
        return Surface.wrap(axis + ((requested - axis) / quarter).rounded() * quarter)
    }

    /// Only stable, multi-view observations can attract an edge. Every
    /// observed wall, including single-view walls, still blocks intersections.
    private func wallTarget(_ wall: Wall, request: Placement, keeping current: Choice?) -> Choice? {
        let edge = wall.b - wall.a
        let length = simd_length(edge)
        guard wall.views >= 3, wall.scatter < 20, wall.incidence >= 0.25,
              length >= 0.9, wall.range <= 5 else { return nil }
        let axis = edge / length
        var normal = XZ(-axis.y,axis.x)
        if simd_dot(observer-wall.a, normal) < 0 { normal = -normal }
        let line = atan2(axis.y,axis.x)
        let angle = heading(request.angle, around: line, keeping: current)
        let local = Placement.rotate(normal, by: -angle)
        let depth = simd_dot(simd_abs(local), size) / 2
        let span = simd_dot(XZ(abs(local.y),abs(local.x)), size)
        let gap = simd_dot(request.center-wall.a,normal) - depth
        guard gap >= -0.36, gap <= (current?.keyed == true ? 0.36 : 0.24) else { return nil }
        // Snap the remaining degree of freedom to the same quarter-meter
        // lattice, projected along the wall, independent of its growing ends.
        let station = (simd_dot(request.center - grid.origin, axis)/step).rounded() * step
        let along = simd_dot(grid.origin-wall.a,axis) + station
        let overlap = min(along + span/2, length) - max(along - span/2, 0)
        guard overlap >= min(0.65, span * 0.65), along >= 0, along <= length else { return nil }
        let center = wall.a + axis * along + normal * (depth + clearance)
        return Choice(pose: Placement(center: center, angle: angle, floorY: request.floorY), keyed: true)
    }

    // A wall lock refers to the original snap and its wall clearance. Using
    // the new roll's width for this comparison would treat a change of tape
    // as movement of the wall. Obstacle tests always use the current width.
    func keyHeld(_ choice: Choice, referenceSize: XZ? = nil) -> Bool {
        if !choice.keyed { return true }
        var reference = self
        if let referenceSize { reference.size = referenceSize }
        return walls.contains { wall in
            guard let target = reference.wallTarget(wall, request: choice.pose, keeping: choice) else { return false }
            return simd_distance(target.pose.center, choice.pose.center) <= 0.025 &&
                abs(Surface.wrap(target.pose.angle-choice.pose.angle)) <= 0.02
        }
    }

    /// Only the first acquisition may preview a partially scanned floor.
    /// In that case placement stays disabled until support grows underneath it.
    func resolve(_ request: Placement, keeping current: Choice? = nil, preview: Bool = false) -> Choice? {
        guard request.angle.isFinite, simd_length_squared(request.center).isFinite else { return nil }
        let angle = heading(request.angle, around: grid.heading, keeping: current)
        let local = Placement.rotate(request.center-grid.origin, by: -grid.heading)
        let nearest = XZ((local.x/step).rounded(), (local.y/step).rounded()) * step
        var best: (choice: Choice, cost: Float)?
        func test(_ choice: Choice, retaining: Bool = false) {
            let p = choice.pose
            let distance = simd_distance(request.center, p.center)
            guard distance <= 1.05 else { return }
            let angleError = abs(Surface.wrap(request.angle-p.angle))
            var cost = distance + angleError * 0.16
            if choice.keyed { cost -= 0.15 }
            if retaining { cost -= 0.055 }
            if let best, cost >= best.cost { return }
            guard supportsCenter(p.center), blocker(p) == nil,
                  !separated(current?.pose.center ?? observer, p.center) else { return }
            if !supported(p) {
                guard preview else { return }
                cost += 2
            }
            if best == nil || cost < best!.cost { best = (choice,cost) }
        }
        if let current, keyHeld(current),
           abs(Surface.wrap(current.pose.angle-request.angle)) < quarter * 0.555 {
            test(current, retaining: true)
        }
        for wall in walls {
            if let target = wallTarget(wall, request: request, keeping: current) { test(target) }
        }
        for radius in 0...4 {
            if let best, best.cost < (Float(radius)-0.5)*step { break }
            for x in -radius...radius {
                for z in -radius...radius where abs(x) == radius || abs(z) == radius {
                    let node = nearest + step * XZ(Float(x),Float(z))
                    let center = grid.origin + Placement.rotate(node, by: grid.heading)
                    test(Choice(pose: Placement(center: center, angle: angle, floorY: request.floorY), keyed: false))
                }
            }
        }
        return best?.choice
    }
}
