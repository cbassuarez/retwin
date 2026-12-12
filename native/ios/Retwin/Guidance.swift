import Foundation
import simd

/// Track capture order independently of delivery time. A stalled callback,
/// delayed frame or discontinuity must not keep a previous pose eligible.
struct FrameEvidence {
    static let timeout: TimeInterval = 0.35
    private var receipt: TimeInterval?
    private var capture: TimeInterval?
    private var frames = 0
    enum Status { case settling, ready, lost }

    mutating func receive(captured: TimeInterval, newest: TimeInterval, now: TimeInterval, normal: Bool) -> Status {
        guard normal, captured.isFinite, newest.isFinite, now.isFinite,
              (0...0.15).contains(newest - captured),
              capture.map({ captured > $0 && captured - $0 <= Self.timeout }) ?? true,
              !expired(now: now) else {
            self = FrameEvidence()
            return .lost
        }
        capture = captured
        receipt = now
        frames += 1
        return frames >= 3 ? .ready : .settling
    }

    func expired(now: TimeInterval) -> Bool {
        guard let receipt else { return false }
        return !(0...Self.timeout).contains(now - receipt)
    }

    func current(now: TimeInterval, newest: TimeInterval) -> Bool {
        guard let capture, frames >= 3, !expired(now: now) else { return false }
        return (0...0.15).contains(newest - capture)
    }
}

struct FloorObservation {
    let id: UUID
    let placement: Placement
    let classified: Bool

    // A large table can resemble an unclassified floor. Reject a conflicting
    // known floor and require a physical check even for classified surfaces.
    func agrees(id: UUID, height: Float, classified: Bool, knownFloors: [Float], limit: Float) -> Bool {
        guard self.id == id, abs(height - placement.floorY) <= limit,
              !self.classified || classified else { return false }
        return classified || knownFloors.allSatisfy { abs($0 - height) <= limit }
    }
}

extension WallTrack {
    // Match registration.ts's quality gate without changing grid or obstacle sensing.
    var sharedWall: Wall? {
        guard let wall = measurement, wall.range > 0, wall.range <= 20,
              wall.incidence > 0.05, wall.incidence <= 1, (0...100).contains(wall.scatter),
              abs(wall.a.x) < 1000, abs(wall.a.y) < 1000,
              abs(wall.b.x) < 1000, abs(wall.b.y) < 1000 else { return nil }
        return wall
    }
}

struct ProposalEvidence {
    let binding: String
    let floor: FloorObservation
    let walls: [UUID: Wall]
    let requestedAt: TimeInterval
    // Remember even the walls beyond the solver's 40-wall input limit.
    // A change in distance ranking alone must not revoke a proposal.
    var omittedWalls = Set<UUID>()

    func expanded(in tracks: [UUID: WallTrack]) -> Bool {
        !walls.isEmpty && tracks.contains {
            walls[$0.key] == nil && !omittedWalls.contains($0.key) && $0.value.sharedWall != nil
        }
    }

    func validResult(for currentBinding: String, now: TimeInterval) -> Bool {
        binding == currentBinding && (0...0.75).contains(now - requestedAt)
    }

    /// Use the same two endpoints even if an anchor grows while it is tracked.
    func supportsWall(_ id: UUID, normal: XZ, center: XZ, limit: Float) -> Bool {
        guard let wall = walls[id], simd_length(normal) > 0.99 else { return false }
        let unit = simd_normalize(normal)
        return abs(simd_dot(wall.a - center, unit)) <= limit &&
            abs(simd_dot(wall.b - center, unit)) <= limit
    }
}

extension Plan {
    // Derive the actual floor pose of the RealityKit entity. The displayed
    // transform may differ slightly from the intended lock as tracking updates.
    func displayedPose(_ rendered: simd_float4x4, locked: Placement) -> Placement? {
        guard agrees(rendered: rendered, with: locked) else { return nil }
        let c = rendered * SIMD4(center.x, 0, center.y, 1)
        let axis = rendered.columns.0
        return Placement(center: XZ(c.x,c.z), angle: atan2(axis.z, axis.x), floorY: c.y)
    }

    /// Check all four plan extremes, so a small rotation at the origin cannot
    /// silently displace distant guides. The limit is a withdrawal threshold.
    func agrees(rendered: simd_float4x4, with placement: Placement) -> Bool {
        let expected = placement.matrix(planCenter: center)
        for x in [center.x - size.x / 2, center.x + size.x / 2] {
            for z in [center.y - size.y / 2, center.y + size.y / 2] {
                let p = SIMD4(x, 0, z, 1)
                guard simd_distance(rendered * p, expected * p) <= driftLimit else { return false }
            }
        }
        return true
    }
}
