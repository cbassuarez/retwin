// glTF's scene transform already establishes metres and Y-up. OBJ has no
// universal unit or up convention. Honour explicit exporter metadata only.
// Keep a normalized local copy so reload and recut see exactly the same file.
const metres: Record<string, number> = {
  m: 1, meter: 1, meters: 1, metre: 1, metres: 1,
  cm: .01, centimeters: .01, centimetres: .01,
  mm: .001, millimeters: .001, millimetres: .001,
  in: .0254, inches: .0254, inch: .0254, ft: .3048, feet: .3048, foot: .3048,
}

function metadata(header: string) {
  const lines = header.slice(0, 8192).split(/\r?\n/)
  const units = new Set<number>(), axes = new Set<string>()
  let unknownUnits = false
  for (const line of lines) {
    if (/^\s*#\s*Retwin normalized OBJ \(met(?:res|ers), Y up\)\s*$/i.test(line)) return { scale: 1, up: 'Y' }
    if (/^\s*#\s*Retwin normalized OBJ \(unknown units, Y up\)\s*$/i.test(line)) return { scale: undefined, up: 'Y' }
    const u = /^\s*#\s*(?:file\s+)?units?\s*[:=]\s*(\S+)\s*$/i.exec(line)?.[1]?.toLowerCase()
    if (u && Object.hasOwn(metres, u)) units.add(metres[u])
    else if (u) unknownUnits = true
    const up = /^\s*#\s*up(?:[ _-]*axis)?\s*[:=]\s*\+?([xyz])\s*$/i.exec(line)?.[1]
    if (up) axes.add(up.toUpperCase())
  }
  if (units.size > 1 || (unknownUnits && units.size) || axes.size > 1) {
    throw Error('Conflicting OBJ declarations. Export your scan as a GLB with the intended orientation and size.')
  }
  return { scale: [...units][0], up: [...axes][0] }
}

export function unitlessOBJ(header: string) {
  return metadata(header).scale == null
}

const vertex = /^([ \t]*v(n)?[ \t]+)(\S+)[ \t]+(\S+)[ \t]+(\S+)(.*)$/

// Permit an implicit Z up only for a strong floor AND ceiling in Z with
// neither end cap in Y. A single panel could just as easily be the back wall.
// Uniformly sample positions rather than assuming export order preserves space.
function positiveZ(text: string) {
  const mins = [Infinity, Infinity], maxs = [-Infinity, -Infinity]
  const points = new Float64Array(32768)
  let n = 0, stride = 1
  for (const line of text.matchAll(/^[ \t]*v[ \t]+\S+[ \t]+(\S+)[ \t]+(\S+)/gm)) {
    const y = +line[1], z = +line[2]
    if (!Number.isFinite(y + z)) return false
    mins[0] = Math.min(mins[0], y); mins[1] = Math.min(mins[1], z)
    maxs[0] = Math.max(maxs[0], y); maxs[1] = Math.max(maxs[1], z)
    if (n === stride * points.length / 2) {
      for (let i = 0; i < points.length / 2; i += 2) {
        points[i] = points[2 * i]; points[i + 1] = points[2 * i + 1]
      }
      stride *= 2
    }
    if (n % stride === 0) { points[2 * n / stride] = y; points[2 * n / stride + 1] = z }
    n++
  }
  if (n < 24 || !(maxs[1] - mins[1] < maxs[0] - mins[0])) return false
  function caps(axis: number) {
    const size = maxs[axis] - mins[axis]
    let lo = 0, hi = 0
    for (let i = 0; i < n / stride; i++) {
      const p = points[2 * i + axis]
      if (p - mins[axis] < size * .002) lo++
      if (maxs[axis] - p < size * .002) hi++
    }
    return [lo * stride / n, hi * stride / n]
  }
  return Math.min(...caps(1)) > .25 && Math.max(...caps(0)) < .08
}

export async function normalizeSourceFiles(files: File[]) {
  const obj = files.find(f => /\.obj$/i.test(f.name))
  if (!obj || files.filter(f => /\.(glb|gltf|obj)$/i.test(f.name)).length !== 1) return files
  const text = await obj.text()
  const { scale, up } = metadata(text)
  const axis = up ?? (positiveZ(text) ? 'Z' : 'Y')
  if (axis === 'Y' && (scale == null || scale === 1)) return files
  // Proper rotations. Preserve UVs, polygons, materials, normals, vertex
  // colours, and relative indices. Scale positions only.
  const parts: string[] = ['# Retwin normalized OBJ (' + (scale ? 'meters' : 'unknown units') + ', Y up)\n']
  let chunk = ''
  for (const row of text.matchAll(/[^\n]+|\n/g)) {
    const line = row[0]
    const m = vertex.exec(line.endsWith('\r') ? line.slice(0, -1) : line)
    if (!m) chunk += line
    else {
      const s = m[2] ? 1 : scale ?? 1
      const x = Number(m[3]) * s, y = Number(m[4]) * s, z = Number(m[5]) * s
      if (![x, y, z].every(Number.isFinite)) throw Error('Check the OBJ vertices or export as GLB.')
      const rotated = axis === 'Z' ? [x, z, -y] : axis === 'X' ? [-y, x, z] : [x, y, z]
      chunk += m[1] + rotated.join(' ') + m[6]
    }
    if (chunk.length >= 131072) { parts.push(chunk); chunk = '' }
  }
  parts.push(chunk)
  const normalized = new File(parts, obj.name, { type: obj.type, lastModified: obj.lastModified })
  return files.map(f => f === obj ? normalized : f)
}
