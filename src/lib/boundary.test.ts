import { describe, expect, it } from 'vitest'
import { diskBoundary, proposeCircles, type MeshSamples, type PlaneCandidate } from './twinfit'
import { rimSearch } from './search'
import { unpackScan } from './loaders'
import { zipSync } from 'fflate'

function panels() {
  const xyz: number[] = [],
    area: number[] = []
  const planes: PlaneCandidate[] = []
  for (const z of [0, 2]) {
    const begin = area.length
    for (let i = -58; i <= 58; i++)
      for (let j = -58; j <= 58; j++) {
        const x = i / 50,
          y = j / 50
        if (z && Math.hypot(x, y) > 1.067) continue
        xyz.push(x, y, z)
        area.push(0.0004)
      }
    planes.push({
      idx: Uint32Array.from({ length: area.length - begin }, (_, k) => begin + k),
      area: (area.length - begin) * 0.0004,
      centroid: [0, 0, z],
      normal: [0, 0, 1],
      rms: 0,
      inliers: area.length - begin,
      orientation: 'vertical',
    })
  }
  const mesh: MeshSamples = {
    P: Float32Array.from(xyz),
    A: Float32Array.from(area),
    N: new Float32Array(xyz.length),
    L: new Float32Array(area.length),
  }
  return { mesh, planes }
}
describe('automatic surface selection', () => {
  it('ranks a disk above a larger wall and fits its actual extent without texture', () => {
    const { mesh, planes } = panels()
    expect(rimSearch(mesh, planes, 2.1336)[0]).toBe(planes[1])
    expect(diskBoundary(mesh, planes[0], 1.0668)?.support ?? 0).toBeLessThan(0.6)
    const rim = proposeCircles(mesh, planes[1], 1.0668, 0.1).find((c) => c.boundary)
    expect(rim?.support).toBeGreaterThan(0.75)
    expect(rim?.fit.center[2]).toBeCloseTo(2)
    expect(Math.abs(rim!.fit.radius - 1.067)).toBeLessThan(0.015)
    expect(rim!.fit.radius).not.toEqual(1.0668)
  })
  it('distinguishes archives with identically named GLBs and rejects ambiguous bundles', async () => {
    const bytes = new Uint8Array([1, 2, 3])
    const file = (name: string, paths: string[]) =>
      new File([zipSync(Object.fromEntries(paths.map((p) => [p, bytes]))) as Uint8Array<ArrayBuffer>], name)
    const [copy] = await unpackScan([file('room-2.zip', ['room.glb', 'notes.txt'])])
    expect(copy.name).toBe('room-2.glb')
    expect(copy.size).toBe(3)
    await expect(unpackScan([file('two.zip', ['one.glb', 'two.glb'])])).rejects.toThrow('one GLB')
    await expect(unpackScan([file('none.zip', ['other.txt'])])).rejects.toThrow('one GLB')
  })
})
