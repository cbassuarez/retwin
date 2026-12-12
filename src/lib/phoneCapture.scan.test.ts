// Local development captures only. These files contain sampled triangle
// centroids, normals, luminance and area, not a survey or full GLB topology.
import { existsSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { discoverRims } from './discoverRims'
import { floorLevel, massSideOf, type MeshSamples } from './twinfit'

const path = (scan: number) => `local-twins/11_18_2026-${scan}.samples.bin`

function load(scan: number): MeshSamples {
  const bytes = readFileSync(path(scan))
  const n = bytes.readUInt32LE(0)
  expect(bytes.length).toBe(4 + 32 * n)
  const f = new Float32Array(bytes.buffer.slice(bytes.byteOffset + 4, bytes.byteOffset + bytes.length))
  return { P: f.subarray(0, 3 * n), N: f.subarray(3 * n, 6 * n), L: f.subarray(6 * n, 7 * n), A: f.subarray(7 * n) }
}

function estimate(scan: number) {
  const mesh = load(scan)
  // Use the automatic sampled rim search with no known diameter. Without
  // vertices there is no independent face fit or exact section to check.
  for (const { rim } of discoverRims(new Float32Array(), mesh)) {
    if (massSideOf(mesh, rim.center, rim.normal).balance < .3) continue
    // The level key frame preserves Y-up. Changing the vertical origin
    // should not change the inferred physical height after undoing it.
    const points = mesh.P.slice()
    function height(offset: number) {
      for (let j = 1; j < points.length; j += 3) points[j] = mesh.P[j] - rim.center[1] + offset
      const floor = floorLevel(points, mesh.N, mesh.A, { below: offset - .3 })
      return floor && (offset - floor.y) * 1000
    }
    const heightMm = height(0)
    if (heightMm === null) continue
    const heights = [heightMm]
    for (let mm = 1; mm < 10; mm++) {
      const shifted = height(mm / 1000)
      if (shifted === null) throw Error('Lost a supported floor when changing only the coordinate origin.')
      heights.push(shifted)
    }
    return { diameterMm: rim.radius * 2000, heightMm, originRangeMm: Math.max(...heights) - Math.min(...heights) }
  }
}

it.skipIf(!existsSync(path(1)))('withholds a room height for the gallery face alone', () => {
  expect(estimate(1)).toBeUndefined()
})

it.skipIf(!existsSync(path(2)) || !existsSync(path(3)))('tracks repeatability of the sampled rim and floor on two views of one room', () => {
  const a = estimate(2), b = estimate(3)
  if (!a || !b) throw Error('Expected a supported rim and floor in both room captures.')
  const diameterGapMm = Math.abs(a.diameterMm - b.diameterMm)
  const heightGapMm = Math.abs(a.heightMm - b.heightMm)
  console.log('Repeat capture diagnostics in mm', { a, b, diameterGapMm, heightGapMm })
  // Development regression ceilings, not physical acceptance tolerances.
  // The two scans may share systematic errors, even if they agree exactly.
  const nominalMm = 84 * 25.4
  for (const scan of [a, b]) {
    expect(Math.abs(scan.diameterMm / nominalMm - 1)).toBeLessThan(.01)
    expect(scan.originRangeMm).toBeLessThan(.001)
  }
  expect(diameterGapMm).toBeLessThan(2)
  expect(heightGapMm).toBeLessThan(16)
})
