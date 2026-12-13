import Foundation
import simd

/// One ARKit mesh anchor, copied in world space out of the delegate callback.
/// No ARKit types here, so that the host checks can build synthetic rooms.
struct MeshChunk {
    let id: UUID
    let vertices: [XYZ]
    let faces: [SIMD3<UInt32>]
    /// ARMeshClassification raw values, one for each face, or empty.
    let kinds: [UInt8]
}

/// The accepted floor plane sets the height. The mesh never moves it.
struct RoomFloor: Equatable {
    let y: Float
    let center: XZ
}

/// The room that the phone has seen: a floor grid, blocking surfaces and walls.
/// A cell is floor, or it is unknown. Unknown is never clear. Blocking surfaces
/// are kept as exact triangles, so a wall does not grow by a cell width. The
/// mesh is guidance only. It never sets the plan scale, the drawing or the floor height.
struct RoomModel {
    typealias Key = SIMD2<Int>
    static let cell: Float = 0.05
    /// Cells each way from the first floor point: 20 m × 20 m in all.
    static let reach = 200
    static let bucket: Float = 0.5
    static let chunkLimit = 512
    /// Mesh noise on a LiDAR floor. Far below the 0.09 m obstacle height.
    static let floorBand: Float = 0.03
    /// The same heights as CameraSamples and the raised planes.
    static let low: Float = 0.09, high: Float = 2.2
    private static let wallKind: UInt8 = 1, floorKind: UInt8 = 2, ceilingKind: UInt8 = 3

    struct Flat { let a, b, c: XZ }
    struct WallFace {
        let normal, middle: XZ
        let a, b, c: XZ
        let area: Float
    }
    private struct Part {
        var floor = Set<Key>()
        var blocks = [Key: [Flat]]()
        var walls = [WallFace]()
    }

    let floorY: Float
    let center: XZ
    private let origin: Key
    private let originBucket: Key
    private var parts = [UUID: Part]()
    private var floorCount = [Key: Int]()
    private var bucketParts = [Key: Set<UUID>]()
    private(set) var walls = [Wall]()
    var revision = 0

    init(floor: RoomFloor) {
        floorY = floor.y
        center = floor.center
        origin = Self.key(floor.center, Self.cell)
        originBucket = Self.key(floor.center, Self.bucket)
    }

    var chunkCount: Int { parts.count }
    var floorArea: Float { Float(floorCount.count) * Self.cell * Self.cell }

    static func key(_ p: XZ, _ size: Float) -> Key {
        Key(Int((p.x / size).rounded(.down)), Int((p.y / size).rounded(.down)))
    }

    private static func finite(_ p: XZ) -> Bool { abs(p.x) <= 1000 && abs(p.y) <= 1000 }

    private func inside(_ k: Key) -> Bool {
        abs(k.x - origin.x) <= Self.reach && abs(k.y - origin.y) <= Self.reach
    }

    private func cellCenter(_ k: Key) -> XZ { (XZ(Float(k.x), Float(k.y)) + 0.5) * Self.cell }

    // MARK: Building

    mutating func remove(_ id: UUID) {
        guard let old = parts.removeValue(forKey: id) else { return }
        for k in old.floor {
            if let n = floorCount[k], n > 1 { floorCount[k] = n - 1 } else { floorCount[k] = nil }
        }
        for k in old.blocks.keys {
            bucketParts[k]?.remove(id)
            if bucketParts[k]?.isEmpty == true { bucketParts[k] = nil }
        }
    }

    /// An update replaces only this chunk's cells and surfaces.
    mutating func replace(_ chunk: MeshChunk) {
        remove(chunk.id)
        guard parts.count < Self.chunkLimit, chunk.kinds.isEmpty || chunk.kinds.count == chunk.faces.count,
              chunk.vertices.allSatisfy({ abs($0.x) <= 1000 && abs($0.y) <= 1000 && abs($0.z) <= 1000 }) else { return }
        let count = UInt32(chunk.vertices.count)
        var part = Part()
        for (i, face) in chunk.faces.enumerated() {
            guard face.x < count, face.y < count, face.z < count else { continue }
            let a = chunk.vertices[Int(face.x)], b = chunk.vertices[Int(face.y)], c = chunk.vertices[Int(face.z)]
            let kind = chunk.kinds.isEmpty ? 0 : chunk.kinds[i]
            let cross = simd_cross(b - a, c - a)
            let twice = simd_length(cross)
            guard twice > 1e-9 else { continue }
            let up = abs(cross.y) / twice
            let ha = a.y - floorY, hb = b.y - floorY, hc = c.y - floorY
            if up > 0.9, kind == 0 || kind == Self.floorKind,
               max(abs(ha), abs(hb), abs(hc)) <= Self.floorBand {
                addFloor(XZ(a.x, a.z), XZ(b.x, b.z), XZ(c.x, c.z), to: &part)
            }
            if kind != Self.ceilingKind, max(ha, hb, hc) > Self.low, min(ha, hb, hc) < Self.high {
                let band = Self.band([a, b, c], low: floorY + Self.low, high: floorY + Self.high)
                if band.count >= 3 {
                    for j in 1..<(band.count - 1) { addBlock(Flat(a: band[0], b: band[j], c: band[j+1]), to: &part) }
                }
            }
            if up < 0.3, kind == Self.wallKind {
                var normal = simd_normalize(XZ(cross.x, cross.z))
                if normal.x < 0 || (normal.x == 0 && normal.y < 0) { normal = -normal }
                let flat = [a, b, c].map { XZ($0.x, $0.z) }
                part.walls.append(WallFace(normal: normal, middle: (flat[0] + flat[1] + flat[2]) / 3,
                                           a: flat[0], b: flat[1], c: flat[2], area: twice / 2))
            }
        }
        for k in part.floor { floorCount[k, default: 0] += 1 }
        for k in part.blocks.keys { bucketParts[k, default: []].insert(chunk.id) }
        parts[chunk.id] = part
    }

    /// Mark a cell only when its center is on the face. A continuous floor mesh
    /// still leaves no gaps, and a partly seen edge cell stays unknown.
    private func addFloor(_ a: XZ, _ b: XZ, _ c: XZ, to part: inout Part) {
        let lo = Self.key(pointwiseMin(pointwiseMin(a, b), c), Self.cell)
        let hi = Self.key(pointwiseMax(pointwiseMax(a, b), c), Self.cell)
        let x0 = max(lo.x, origin.x - Self.reach), x1 = min(hi.x, origin.x + Self.reach)
        let z0 = max(lo.y, origin.y - Self.reach), z1 = min(hi.y, origin.y + Self.reach)
        guard x0 <= x1, z0 <= z1 else { return }
        for x in x0...x1 {
            for z in z0...z1 where Self.contains(cellCenter(Key(x, z)), a, b, c) { part.floor.insert(Key(x, z)) }
        }
    }

    private func addBlock(_ flat: Flat, to part: inout Part) {
        let lo = Self.key(pointwiseMin(pointwiseMin(flat.a, flat.b), flat.c), Self.bucket)
        let hi = Self.key(pointwiseMax(pointwiseMax(flat.a, flat.b), flat.c), Self.bucket)
        let reach = Self.reach / 10 + 1
        let x0 = max(lo.x, originBucket.x - reach), x1 = min(hi.x, originBucket.x + reach)
        let z0 = max(lo.y, originBucket.y - reach), z1 = min(hi.y, originBucket.y + reach)
        guard x0 <= x1, z0 <= z1 else { return }
        for x in x0...x1 {
            for z in z0...z1 { part.blocks[Key(x, z), default: []].append(flat) }
        }
    }

    /// The part of a face between two heights, projected onto the floor.
    /// A rounded wall base below 0.09 m does not reach into the clearance.
    static func band(_ face: [XYZ], low: Float, high: Float) -> [XZ] {
        func clip(_ polygon: [XYZ], _ keep: (XYZ) -> Float) -> [XYZ] {
            guard var previous = polygon.last else { return [] }
            var out = [XYZ](), before = keep(previous)
            for p in polygon {
                let now = keep(p)
                if (now >= 0) != (before >= 0) { out.append(previous + (p - previous) * (before / (before - now))) }
                if now >= 0 { out.append(p) }
                previous = p
                before = now
            }
            return out
        }
        return clip(clip(face) { $0.y - low }) { high - $0.y }.map { XZ($0.x, $0.z) }
    }

    static func contains(_ p: XZ, _ a: XZ, _ b: XZ, _ c: XZ) -> Bool {
        func side(_ u: XZ, _ v: XZ) -> Float { (v.x - u.x) * (p.y - u.y) - (v.y - u.y) * (p.x - u.x) }
        let d1 = side(a, b), d2 = side(b, c), d3 = side(c, a)
        return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
    }

    /// Separating axis test of a face, possibly a vertical one seen edge-on,
    /// against a box centered at the origin.
    static func overlaps(_ a: XZ, _ b: XZ, _ c: XZ, half: XZ) -> Bool {
        let lo = pointwiseMin(pointwiseMin(a, b), c), hi = pointwiseMax(pointwiseMax(a, b), c)
        if lo.x > half.x || hi.x < -half.x || lo.y > half.y || hi.y < -half.y { return false }
        func separates(_ p: XZ, _ q: XZ) -> Bool {
            let n = XZ(q.y - p.y, p.x - q.x)
            guard simd_length_squared(n) > 1e-12 else { return false }
            let r = abs(n.x) * half.x + abs(n.y) * half.y
            let s1 = simd_dot(n, a), s2 = simd_dot(n, b), s3 = simd_dot(n, c)
            return min(s1, s2, s3) > r || max(s1, s2, s3) < -r
        }
        return !separates(a, b) && !separates(b, c) && !separates(c, a)
    }

    // MARK: Queries

    func isFloor(_ p: XZ) -> Bool {
        guard Self.finite(p) else { return false }
        let k = Self.key(p, Self.cell)
        return inside(k) && floorCount[k] != nil
    }

    /// Every cell under the footprint, with a half-cell margin, is floor, or the
    /// fallback (the floor plane) holds at its center. Holes stay unknown.
    func covers(_ pose: Placement, half: XZ, or fallback: (XZ) -> Bool = { _ in false }) -> Bool {
        guard Self.finite(pose.center), pose.angle.isFinite, half.x > 0, half.y > 0 else { return false }
        let margin = Self.cell * 0.7072
        let reach = half + XZ(repeating: margin)
        let cosine = abs(cos(pose.angle)), sine = abs(sin(pose.angle))
        let box = XZ(cosine * reach.x + sine * reach.y, sine * reach.x + cosine * reach.y)
        let lo = Self.key(pose.center - box, Self.cell), hi = Self.key(pose.center + box, Self.cell)
        guard inside(lo), inside(hi) else { return false }
        for x in lo.x...hi.x {
            for z in lo.y...hi.y {
                let k = Key(x, z), p = cellCenter(k)
                let local = Placement.rotate(p - pose.center, by: -pose.angle)
                guard abs(local.x) <= reach.x, abs(local.y) <= reach.y else { continue }
                if floorCount[k] == nil && !fallback(p) { return false }
            }
        }
        return true
    }

    /// The first observed surface between 0.09 m and 2.2 m inside the footprint.
    func blocker(_ pose: Placement, half: XZ) -> XZ? {
        guard Self.finite(pose.center), pose.angle.isFinite else { return pose.center }
        let cosine = abs(cos(pose.angle)), sine = abs(sin(pose.angle))
        let box = XZ(cosine * half.x + sine * half.y, sine * half.x + cosine * half.y)
        let reach = Self.reach / 10 + 1
        let lo = Self.key(pose.center - box, Self.bucket), hi = Self.key(pose.center + box, Self.bucket)
        let x0 = max(lo.x, originBucket.x - reach), x1 = min(hi.x, originBucket.x + reach)
        let z0 = max(lo.y, originBucket.y - reach), z1 = min(hi.y, originBucket.y + reach)
        guard x0 <= x1, z0 <= z1 else { return nil }
        func local(_ p: XZ) -> XZ { Placement.rotate(p - pose.center, by: -pose.angle) }
        for x in x0...x1 {
            for z in z0...z1 {
                let k = Key(x, z)
                for id in bucketParts[k] ?? [] {
                    for f in parts[id]?.blocks[k] ?? [] {
                        let a = local(f.a), b = local(f.b), c = local(f.c)
                        guard Self.overlaps(a, b, c, half: half) else { continue }
                        let hit = pointwiseMin(pointwiseMax((a + b + c) / 3, -half), half)
                        return pose.center + Placement.rotate(hit, by: pose.angle)
                    }
                }
            }
        }
        return nil
    }

    // MARK: Walls

    /// Group wall faces by direction, then by distance along the mean normal.
    /// Split a group where it has a gap. These walls block and print. They are
    /// seen once, so they never align a snap.
    mutating func refreshWalls() {
        var faces = [WallFace]()
        for part in parts.values { faces += part.walls }
        walls = Self.walls(faces, around: center)
    }

    static func walls(_ faces: [WallFace], around reference: XZ) -> [Wall] {
        struct Row { let d, lo, hi, area: Float }
        let step = Float.pi / 90
        var bins = [[Int]](repeating: [], count: 90), weight = [Float](repeating: 0, count: 90)
        for (i, f) in faces.enumerated() {
            let bin = min(89, max(0, Int(((atan2(f.normal.y, f.normal.x) + .pi / 2) / step).rounded(.down))))
            bins[bin].append(i)
            weight[bin] += f.area
        }
        var used = [Bool](repeating: false, count: 90), result = [Wall]()
        for seed in (0..<90).sorted(by: { weight[$0] > weight[$1] }) where !used[seed] && !bins[seed].isEmpty {
            var members = [Int]()
            for offset in -1...1 {
                let b = (seed + offset + 90) % 90
                if used[b] { continue }
                used[b] = true
                members += bins[b]
            }
            let seedNormal = faces[bins[seed][0]].normal
            var sum = XZ.zero
            for i in members {
                let n = faces[i].normal
                sum += (simd_dot(n, seedNormal) < 0 ? -n : n) * faces[i].area
            }
            guard simd_length(sum) > 1e-6 else { continue }
            let normal = simd_normalize(sum), axis = XZ(-normal.y, normal.x)
            var rows = members.map { i -> Row in
                let f = faces[i]
                let t1 = simd_dot(axis, f.a - reference), t2 = simd_dot(axis, f.b - reference), t3 = simd_dot(axis, f.c - reference)
                return Row(d: simd_dot(normal, f.middle - reference), lo: min(t1, t2, t3), hi: max(t1, t2, t3), area: f.area)
            }
            rows.sort { $0.d < $1.d }
            var start = 0
            for end in 1...rows.count {
                if end < rows.count && rows[end].d - rows[end - 1].d <= 0.04 { continue }
                let cluster = rows[start..<end]
                start = end
                let area = cluster.reduce(Float(0)) { $0 + $1.area }
                guard area >= 0.1 else { continue }
                let d = cluster.reduce(Float(0)) { $0 + $1.d * $1.area } / area
                let line = reference + normal * d
                func emit(_ lo: Float, _ hi: Float, _ seen: Float) {
                    guard hi - lo >= 0.3, seen >= 0.05, result.count < 256 else { return }
                    result.append(Wall(a: line + axis * lo, b: line + axis * hi, range: 0, incidence: 0, scatter: 0, views: 1))
                }
                let spans = cluster.sorted { $0.lo < $1.lo }
                var lo = spans[0].lo, hi = spans[0].hi, seen: Float = 0
                for s in spans {
                    if s.lo > hi + 0.3 {
                        emit(lo, hi, seen)
                        lo = s.lo
                        hi = s.hi
                        seen = 0
                    }
                    hi = max(hi, s.hi)
                    seen += s.area
                }
                emit(lo, hi, seen)
            }
        }
        return result
    }

    /// Drop a seen-once mesh wall that repeats a plane wall within 5 cm and 3°.
    static func adding(_ extra: [Wall], to walls: [Wall]) -> [Wall] {
        var out = walls
        for w in extra {
            let edge = w.b - w.a, length = simd_length(edge)
            guard length > 0.05 else { continue }
            let axis = edge / length
            let repeated = walls.contains { v in
                let other = v.b - v.a, span = simd_length(other)
                guard span > 0.05, abs(simd_dot(axis, other / span)) >= cos(3 * Float.pi / 180) else { return false }
                let normal = XZ(-axis.y, axis.x)
                guard abs(simd_dot(v.a - w.a, normal)) <= 0.05, abs(simd_dot(v.b - w.a, normal)) <= 0.05 else { return false }
                let s1 = simd_dot(v.a - w.a, axis), s2 = simd_dot(v.b - w.a, axis)
                return min(s1, s2) <= length && max(s1, s2) >= 0
            }
            if !repeated { out.append(w) }
        }
        return out
    }

    // MARK: Saved outline

    /// The outer edge of the connected floor under the placement, then other
    /// floor areas of 1 m² or more. Holes under furniture are not kept: a saved
    /// floor shows coverage, the same as a plane boundary.
    func floorOutlines(around point: XZ, limit: Int = 64) -> [[XZ]] {
        guard Self.finite(point) else { return [] }
        var remaining = Set(floorCount.keys)
        var components = [Set<Key>]()
        func flood(_ seed: Key) -> Set<Key> {
            var region = Set<Key>(), queue = [seed]
            remaining.remove(seed)
            while let k = queue.popLast() {
                region.insert(k)
                for n in [Key(k.x + 1, k.y), Key(k.x - 1, k.y), Key(k.x, k.y + 1), Key(k.x, k.y - 1)]
                    where remaining.contains(n) {
                    remaining.remove(n)
                    queue.append(n)
                }
            }
            return region
        }
        let start = Self.key(point, Self.cell)
        if remaining.contains(start) { components.append(flood(start)) }
        var others = [Set<Key>]()
        for seed in Array(floorCount.keys) where remaining.contains(seed) {
            let region = flood(seed)
            if region.count >= 400 { others.append(region) }
        }
        components += others.sorted { $0.count > $1.count }
        var out = [[XZ]]()
        for region in components.prefix(limit) {
            guard let loop = Self.outerLoop(region) else { continue }
            var tolerance = Self.cell
            var polygon = Self.simplify(loop, tolerance: tolerance)
            while polygon.count > 2048 {
                tolerance *= 2
                polygon = Self.simplify(loop, tolerance: tolerance)
            }
            if polygon.count >= 3 { out.append(polygon) }
        }
        return out
    }

    /// Walk the cell edges with the region on the left. At a pinch, turn left
    /// first so that each loop stays simple. Keep the loop with the largest area.
    static func outerLoop(_ cells: Set<Key>) -> [XZ]? {
        var next = [Key: [Key]]()
        for k in cells {
            let i = k.x, j = k.y
            if !cells.contains(Key(i, j - 1)) { next[Key(i, j), default: []].append(Key(i + 1, j)) }
            if !cells.contains(Key(i + 1, j)) { next[Key(i + 1, j), default: []].append(Key(i + 1, j + 1)) }
            if !cells.contains(Key(i, j + 1)) { next[Key(i + 1, j + 1), default: []].append(Key(i, j + 1)) }
            if !cells.contains(Key(i - 1, j)) { next[Key(i, j + 1), default: []].append(Key(i, j)) }
        }
        var best: (loop: [Key], area: Int)?
        for origin in Array(next.keys) {
            while let first = next[origin]?.popLast() {
                var loop = [origin], previous = origin, current = first, steps = 0
                while current != origin, steps < 4 * cells.count + 8 {
                    loop.append(current)
                    guard var outs = next[current], !outs.isEmpty else { break }
                    let dx = current.x - previous.x, dz = current.y - previous.y
                    var pick = 0, score = Int.min
                    for (n, end) in outs.enumerated() {
                        let ex = end.x - current.x, ez = end.y - current.y
                        let value = 2 * (dx * ez - dz * ex) + (dx * ex + dz * ez)
                        if value > score { score = value; pick = n }
                    }
                    let end = outs.remove(at: pick)
                    next[current] = outs
                    previous = current
                    current = end
                    steps += 1
                }
                guard current == origin, loop.count >= 4 else { continue }
                var twice = 0
                for (p, q) in zip(loop, loop.dropFirst() + [loop[0]]) { twice += p.x * q.y - q.x * p.y }
                if best == nil || abs(twice) > best!.area { best = (loop, abs(twice)) }
            }
        }
        guard let loop = best?.loop else { return nil }
        // Keep corners only.
        var corners = [XZ]()
        for (i, v) in loop.enumerated() {
            let a = loop[(i + loop.count - 1) % loop.count], b = loop[(i + 1) % loop.count]
            let ax = v.x - a.x, az = v.y - a.y, bx = b.x - v.x, bz = b.y - v.y
            if ax * bz - az * bx != 0 { corners.append(XZ(Float(v.x), Float(v.y)) * Self.cell) }
        }
        return corners.count >= 3 ? corners : nil
    }

    static func simplify(_ loop: [XZ], tolerance: Float) -> [XZ] {
        guard loop.count > 4 else { return loop }
        var far = 0, distance: Float = 0
        for (i, p) in loop.enumerated() where simd_distance(p, loop[0]) > distance {
            far = i
            distance = simd_distance(p, loop[0])
        }
        guard far > 0 else { return loop }
        let first = douglas(Array(loop[0...far]), tolerance)
        let second = douglas(Array(loop[far...]) + [loop[0]], tolerance)
        return Array(first.dropLast()) + Array(second.dropLast())
    }

    private static func douglas(_ p: [XZ], _ tolerance: Float) -> [XZ] {
        guard p.count > 2 else { return p }
        var keep = [Bool](repeating: false, count: p.count)
        keep[0] = true
        keep[p.count - 1] = true
        var stack = [(0, p.count - 1)]
        while let range = stack.popLast() {
            let (s, e) = range
            guard e > s + 1 else { continue }
            var index = s, worst: Float = 0
            for i in (s + 1)..<e {
                let d = gap(p[i], p[s], p[e])
                if d > worst { worst = d; index = i }
            }
            if worst > tolerance {
                keep[index] = true
                stack.append((s, index))
                stack.append((index, e))
            }
        }
        return p.indices.filter { keep[$0] }.map { p[$0] }
    }

    private static func gap(_ p: XZ, _ a: XZ, _ b: XZ) -> Float {
        let ab = b - a, length = simd_length_squared(ab)
        guard length > 1e-12 else { return simd_distance(p, a) }
        return simd_distance(p, a + ab * max(0, min(1, simd_dot(p - a, ab) / length)))
    }
}

/// Mesh work stays off the main actor. The tracker reads only snapshots, and
/// a newer revision always replaces an older one.
actor RoomBuilder {
    private var chunks = [UUID: MeshChunk]()
    private var model: RoomModel?
    private var revision = 0

    func update(_ changed: [MeshChunk], removed: [UUID], floor: RoomFloor?) -> RoomModel? {
        for id in removed {
            chunks[id] = nil
            model?.remove(id)
        }
        for chunk in changed where chunks[chunk.id] != nil || chunks.count < RoomModel.chunkLimit {
            chunks[chunk.id] = chunk
            model?.replace(chunk)
        }
        if let floor, model.map({ abs($0.floorY - floor.y) > RoomModel.floorBand }) ?? true {
            var next = RoomModel(floor: floor)
            for chunk in chunks.values { next.replace(chunk) }
            model = next
        }
        guard var current = model else { return nil }
        current.refreshWalls()
        revision += 1
        current.revision = revision
        model = current
        return current
    }
}
