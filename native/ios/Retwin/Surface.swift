import Foundation
import simd

/// ARKit uses -Z forward, +Y up. Work directly in the raw camera image for
/// both the full resolution tape samples and the lower resolution depth map.
struct CameraLens {
    let world: simd_float4x4
    let lens: simd_float3x3
    let size: XZ
    private let camera: simd_float4x4

    init(world: simd_float4x4, lens: simd_float3x3, size: XZ) {
        self.world = world
        self.lens = lens
        self.size = size
        camera = world.inverse
    }

    func image(_ point: XYZ) -> XZ? {
        let p = camera * SIMD4(point, 1)
        guard p.z < -0.15 else { return nil }
        let x = lens.columns.2.x - lens.columns.0.x * p.x / p.z
        let y = lens.columns.2.y + lens.columns.1.y * p.y / p.z
        guard x >= 0, x < size.x, y >= 0, y < size.y else { return nil }
        return XZ(x, y)
    }

    func unproject(_ pixel: XZ, depth: Float) -> XYZ {
        let x = (pixel.x - lens.columns.2.x) / lens.columns.0.x
        let y = (lens.columns.2.y - pixel.y) / lens.columns.1.y
        let p = world * SIMD4(x * depth, y * depth, -depth, 1)
        return XYZ(p.x,p.y,p.z)
    }
}

enum Surface {
    /// Use rays through two screen points to get a heading in any interface orientation.
    /// A drag must hit in front of the viewer, never beyond a shallow horizon.
    static func intersect(_ origin: XYZ, _ direction: XYZ, floorY: Float) -> XZ? {
        guard origin.y > floorY, direction.y < -0.15 else { return nil }
        let t = (floorY - origin.y) / direction.y
        guard t > 0, t <= 6 else { return nil }
        let p = origin + t * direction
        return XZ(p.x,p.z)
    }

    static func wrap(_ angle: Float) -> Float { atan2(sin(angle), cos(angle)) }

    /// A long, nearby plane may supply a useful orientation. It does not imply a
    /// correspondence with the scan. Prefer the nearest cardinal turn to the user.
    static func alignment(angle: Float, center: XZ, walls: [Wall], capture: Float) -> Float? {
        var best: (Float, Float)?
        for wall in walls where wall.scatter < 35 {
            let edge = wall.b - wall.a
            let length = simd_length(edge)
            guard length >= 0.9 else { continue }
            let axis = edge / length
            let nearest = wall.a + axis * max(0, min(length, simd_dot(center - wall.a, axis)))
            let distance = simd_distance(nearest,center)
            guard distance < 4 else { continue }
            let quarter = Float.pi / 2
            let error = (atan2(edge.y, edge.x) - angle).remainder(dividingBy: quarter)
            guard abs(error) <= capture else { continue }
            let cost = abs(error) + 0.015 * distance + 0.03 / length
            if best == nil || cost < best!.0 { best = (cost, angle + error) }
        }
        return best?.1
    }

    /// Conservative footprint check. ARKit returns partial geometry. No returns
    /// means unknown, never "clear". Include walls on camera-only devices.
    static func obstruction(pose: Placement, size: XZ, walls: [Wall], raised: [XZ]) -> XZ? {
        let half = size * 0.5 + XZ(repeating: 0.04)
        func inside(_ point: XZ) -> Bool {
            let p = Placement.rotate(point - pose.center, by: -pose.angle)
            return abs(p.x) < half.x && abs(p.y) < half.y
        }
        for wall in walls {
            if let hit = GridSnap.crossing(from: wall.a, to: wall.b, pose: pose, half: half) { return hit }
        }
        // Isolated depth returns are common at occluding edges.
        let hits = raised.filter(inside)
        guard hits.count >= 4 else { return nil }
        for p in hits where hits.lazy.filter({ simd_distance($0,p) < 0.36 }).prefix(4).count >= 4 { return p }
        return nil
    }

    /// Only suggest small displacements on the observed supporting plane. The
    /// user decides whether to take one. The live placement never jumps.
    static func alternative(_ pose: Placement, size: XZ, walls: [Wall], raised: [XZ],
                            supported: (XZ) -> Bool) -> XZ? {
        for distance: Float in [0.15,0.35,0.65,1] {
            for index in 0..<8 {
                let delta = Placement.rotate(XZ(distance,0), by: pose.angle + Float(index) * .pi / 4)
                let candidate = Placement(center: pose.center + delta, angle: pose.angle, floorY: pose.floorY)
                if supported(candidate.center),
                   obstruction(pose: candidate, size: size, walls: walls, raised: raised) == nil { return delta }
            }
        }
        return nil
    }
}

/// The two band boundaries already include stock, side and corner joins.
/// Build a path through the middle of the actual material, even on a left or
/// inside run. Probe tangents over real arc length rather than mesh vertices.
struct TapeRoute {
    struct Run {
        let id: String
        let color: XYZ?
        let width: Float
        let path: [XZ]
        let distance: [Float]
        var length: Float { distance.last ?? 0 }

        init?(_ lane: Plan.Lane) {
            guard lane.plane == "floor" else { return nil }
            id = lane.id
            color = lane.color
            width = lane.width
            var path = [XZ](), arc = [Float]()
            for (a,b) in zip(lane.band[0],lane.band[1]) {
                let p = XZ(a.x + b.x,a.z + b.z) * 0.5
                let d = path.last.map { simd_distance(p,$0) } ?? 0
                if !path.isEmpty && d < 0.00001 { continue }
                path.append(p)
                arc.append((arc.last ?? 0) + d)
            }
            guard path.count >= 2 else { return nil }
            self.path = path
            distance = arc
        }

        func at(_ s: Float) -> XZ {
            let t = min(length,max(0,s))
            var i = 0, j = path.count - 1
            while j - i > 1 {
                let m = (i+j) / 2
                if distance[m] < t { i = m } else { j = m }
            }
            let gap = distance[j] - distance[i]
            return gap > 0 ? path[i] + (path[j] - path[i]) * ((t-distance[i]) / gap) : path[i]
        }

        /// A rejected bend may still have a nearby straight patch. This only
        /// points to a new spot. The detector must wait for the user to aim.
        func nearbyProfile(_ station: Float) -> Profile? {
            for index in 1...20 {
                for sign: Float in [1,-1] {
                    let s = station + Float(index) * 0.01 * sign
                    if let patch = profile(at: s) { return patch }
                }
            }
            return nil
        }

        func profile(at s: Float) -> Profile? {
            guard (0.012...0.12).contains(width) else { return nil }
            let center = at(s)
            // Dense mesh contours are seldom perfectly straight for 90 mm.
            // Try shorter patches as needed. Keep the exact station and insist
            // all five stripes still lie within 3 mm of a common support line.
            for radius: Float in [0.045,0.030,0.022,0.016] where s >= radius && length-s >= radius {
                let left = at(s - radius), right = at(s + radius)
                let chord = right-left
                guard simd_length(chord) >= 1.70 * radius else { continue }
                let along = simd_normalize(chord)
                let across = XZ(-along.y,along.x)
                let step = radius * 0.40
                var valid = true
                for i in -2...2 where i != 0 {
                    let d = Float(i) * step
                    let p = at(s+d) - center
                    if abs(simd_dot(p,across)) > 0.003 || simd_dot(p,along) / d < 0.70 {
                        valid = false
                        break
                    }
                }
                if valid {
                    return Profile(id: id, center: center, along: along, width: width, color: color, step: step)
                }
            }
            return nil
        }
    }

    struct Profile {
        let id: String
        let center, along: XZ
        let width: Float
        let color: XYZ?
        var step: Float = 0.018
        var normal: XZ { XZ(-along.y,along.x) }
    }

    struct Target {
        let run: Int
        let station: Float
        let gap: Float
    }

    let runs: [Run]
    init(_ plan: Plan) { runs = plan.lanes.compactMap(Run.init) }

    func nearest(_ p: XZ, run: Int? = nil) -> Target? {
        var best: Target?
        for (i,r) in runs.enumerated() where run == nil || run == i {
            for j in 1..<r.path.count {
                let a = r.path[j-1], d = r.path[j] - a
                let t = max(0,min(1,simd_dot(p-a,d) / simd_length_squared(d)))
                let gap = simd_distance(p,a+d*t)
                if gap < (best?.gap ?? .infinity) {
                    best = Target(run: i, station: r.distance[j-1] + t * simd_length(d), gap: gap)
                }
            }
        }
        return best
    }
}

/// Paired edge detector in floor metres. The browser stock color gives a weak
/// prior, never the result. Reject weak, ambiguous, wrong-width and corner views.
/// YCbCr uses full-range 8-bit values as in the uncomposited ARKit camera frame.
enum TapeDetector {
    private static func matches(_ sample: XYZ, _ rgb: XYZ?) -> Bool {
        guard let rgb else { return true }
        let expected = XZ(-0.169*rgb.x - 0.331*rgb.y + 0.5*rgb.z, 0.5*rgb.x - 0.419*rgb.y - 0.081*rgb.z)
        let observed = XZ(sample.y - 128, sample.z - 128)
        if simd_length(expected) < 20 { return simd_length(observed) < 46 }
        return simd_length(observed) >= 10 &&
            simd_dot(simd_normalize(expected),simd_normalize(observed)) > 0.66
    }

    private static func section(width: Float, color: XYZ?, sample: (Float) -> XYZ?) -> Float? {
        let step = max(0.001,min(width/16,0.002))
        let half = Int((0.5 * width / step).rounded())
        let search = Int(min(0.05,width * 1.4) / step)
        let reach = search + half + 6
        var pixels = [XYZ]()
        for i in -reach...reach {
            guard let p = sample(Float(i) * step) else { return nil }
            pixels.append(p)
        }
        var scores = [(Int,Float)]()
        let shoulder = min(4,max(2,half / 3))
        for i in (reach - search)...(reach + search) {
            let a = i - half, b = i + half
            let left = pixels[a-shoulder], right = pixels[b+shoulder]
            let first = pixels[a+shoulder], end = pixels[b-shoulder]
            let middle = pixels[i]
            let stripe = (first + middle + end) / 3
            guard matches(stripe,color) else { continue }
            let l = first - left, r = end - right
            let contrast = min(simd_length(l),simd_length(r))
            let variation = max(simd_distance(first,middle),simd_distance(end,middle))
            guard contrast > 29, variation < contrast * 0.47,
                  simd_dot(simd_normalize(l),simd_normalize(r)) > 0.72 else { continue }
            let edge = min(simd_distance(pixels[a-1],pixels[a+1]),simd_distance(pixels[b-1],pixels[b+1]))
            guard edge > contrast * 0.28 else { continue }
            scores.append((i - reach,contrast + edge - variation))
        }
        guard let best = scores.max(by: { $0.1 < $1.1 }),
              !scores.contains(where: { abs($0.0-best.0) > 3 && $0.1 > best.1 * 0.75 }) else { return nil }
        let near = scores.filter { abs($0.0-best.0) <= 2 }
        return step * near.reduce(Float.zero) { $0 + Float($1.0)*$1.1 } / near.reduce(Float.zero) { $0 + $1.1 }
    }

    static func offset(_ line: TapeRoute.Profile, sample: (XZ) -> XYZ?) -> Float? {
        guard (0.012...0.12).contains(line.width) else { return nil }
        var offsets = [Float]()
        for i in -2...2 {
            let p = line.center + line.along * (Float(i) * line.step)
            if let d = section(width: line.width, color: line.color, sample: { sample(p + line.normal * $0) }) {
                offsets.append(d)
            }
        }
        guard offsets.count >= 4 else { return nil }
        offsets.sort()
        let center = offsets[offsets.count/2]
        guard offsets.filter({ abs($0-center) < 0.004 }).count >= 4 else { return nil }
        return center
    }
}

/// Demand a fresh, consistent observation at the *same* spot from a second
/// viewpoint. This checks local consistency only. Never write a survey miss.
struct TapeHistory {
    struct Sample {
        let line: TapeRoute.Profile
        let offset: Float
        let time: Double
        let camera: XZ
    }
    private var samples = [Sample]()
    mutating func reset() { samples.removeAll(keepingCapacity: true) }
    mutating func add(_ s: Sample) -> Float? {
        guard s.offset.isFinite, s.time.isFinite else { samples.removeAll(); return nil }
        // Once an edge disappears or moves, old readings must not supply
        // even one of the three views required for a fresh indication.
        if let last = samples.last {
            guard s.time > last.time else { return nil }
            if s.time - last.time > 0.35 || abs(last.offset - s.offset) >= 0.004 { reset() }
        }
        samples.removeAll {
            s.time - $0.time > 2.5 || $0.line.id != s.line.id ||
                simd_distance($0.line.center,s.line.center) > 0.075 ||
                simd_dot(s.line.along,$0.line.along) < 0.98
        }
        samples.append(s)
        while let first = samples.first, abs(first.offset - s.offset) >= 0.004 { samples.removeFirst() }
        guard samples.count >= 3, samples.allSatisfy({ abs($0.offset - s.offset) < 0.004 }),
              samples.contains(where: { simd_distance($0.camera,s.camera) >= 0.08 }) else { return nil }
        return samples.map(\.offset).sorted()[samples.count / 2]
    }
}

/// Keep a short, bounded obstacle memory while the phone pans. A depth pixel
/// revisited from the same frame cannot turn a single reflection into a wall.
/// This is an advisory layer. An empty cell says nothing about clearance.
struct ObstacleMap {
    private struct Cell {
        var center: XZ
        var last: Double
        var repeated: Bool
    }
    private var cells = [SIMD2<Int>: Cell]()
    private var last = -Double.infinity

    mutating func add(_ points: [XZ], time: Double) -> [XZ] {
        guard time.isFinite else { return [] }
        if time - last >= 0.12 {
            cells = cells.filter { time - $0.value.last < 4 }
            for p in points where abs(p.x) < 1000 && abs(p.y) < 1000 {
                let key = SIMD2(Int((p.x * 10).rounded(.down)),Int((p.y * 10).rounded(.down)))
                let old = cells[key]
                if old?.last == time { continue }
                if old == nil && cells.count >= 4096 { continue }
                cells[key] = Cell(center: p, last: time, repeated: old != nil)
            }
            last = time
        }
        return cells.values.compactMap { $0.repeated ? $0.center : nil }
    }
}

// One texture repeat is exactly one meter in AR world coordinates. Keep the
// same origin and axes as the observed plane grows, even when ARKit rebases it.
// Neither a gesture nor a change in the model transform can move this grid.
struct FloorGridBasis {
    static let divisions = 4
    let origin: XZ
    let heading: Float

    func textureCoordinates(_ local: XYZ, on plane: simd_float4x4) -> XZ {
        let world = plane * SIMD4(local, 1)
        return Placement.rotate(XZ(world.x, world.z) - origin, by: -heading)
    }

    // RealityKit culls back faces on iOS 17. Wind the observed triangles
    // toward +Y, preserving holes and concavities in the supplied mesh.
    static func faces(_ vertices: [XYZ], _ indices: [Int16]) -> [UInt32]? {
        guard !indices.isEmpty, indices.count.isMultiple(of: 3),
              indices.allSatisfy({ $0 >= 0 && Int($0) < vertices.count }) else { return nil }
        var result = indices.map(UInt32.init)
        for i in stride(from: 0, to: indices.count, by: 3) {
            let a = vertices[Int(indices[i])], b = vertices[Int(indices[i+1])], c = vertices[Int(indices[i+2])]
            if simd_cross(b-a, c-a).y < 0 { result.swapAt(i+1, i+2) }
        }
        return result
    }

    static func opacity(elapsed: TimeInterval, reducedMotion: Bool) -> Float {
        let t = reducedMotion ? 1 : Float(max(0, min(1, elapsed / 0.32)))
        return t * t * (3 - 2 * t)
    }
}
