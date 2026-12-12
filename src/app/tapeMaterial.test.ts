import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { TapeStock } from '../lib/tape'
import { tapeMaterial } from './tapeMaterial'

const stocks = (['cloth', 'crepe', 'vinyl', 'film', 'scrim'] as const).map((finish): TapeStock => ({
  id: finish, name: finish, family: 'Measured', examples: '', label: '', uses: ['layout'],
  width: 0.048, widthSigma: 0.0001, edgeRag: 0.0002, thickness: 0.00014,
  color: [48, 127, 203], colorName: 'Blue', finish, coreId: 0.0762, rollOd: 0.11,
}))

describe('tape backing', () => {
  it.each(stocks)('keeps $finish dye separate from neutral surface maps', stock => {
    const m = tapeMaterial(stock, true)
    const [r, g, b] = stock.color
    expect(m.color.getHex()).toBe((r << 16) | (g << 8) | b)
    expect(m.normalMapType).toBe(THREE.TangentSpaceNormalMap)
    expect(m.bumpMap).toBeNull()
    expect(m.map?.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(m.normalMap?.colorSpace).toBe(THREE.NoColorSpace)
    expect(m.roughnessMap?.colorSpace).toBe(THREE.NoColorSpace)
    for (const map of [m.map, m.normalMap, m.roughnessMap]) {
      expect(map).toMatchObject({
        wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
        generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
      })
    }
    for (const map of [m.map, m.roughnessMap]) {
      const { data } = (map as THREE.DataTexture).image
      let low = 255, high = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) throw Error('Tinted surface map')
        low = Math.min(low, data[i])
        high = Math.max(high, data[i])
      }
      expect(high).toBeGreaterThan(low)
      if (map === m.map) expect(low).toBeGreaterThan(230)
    }
  })

  it('keeps unit-length normals continuous across both seams and each finish distinct', () => {
    const surfaces = stocks.map(stock => {
      const m = tapeMaterial(stock, true)
      const { data, width: n } = (m.normalMap as THREE.DataTexture).image
      const roughness = (m.roughnessMap as THREE.DataTexture).image.data
      let u = 0, v = 0, rough = 0, error = 0, across = 0, along = 0, seamX = 0, seamY = 0
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const i = 4 * (y * n + x)
        const nx = data[i] / 127.5 - 1, ny = data[i + 1] / 127.5 - 1, nz = data[i + 2] / 127.5 - 1
        error = Math.max(error, Math.abs(Math.sqrt(nx * nx + ny * ny + nz * nz) - 1))
        u += nx * nx
        v += ny * ny
        rough += roughness[i + 1]
        const dx = Math.abs(data[i] - data[4 * (y * n + (x + 1) % n)])
        const dy = Math.abs(data[i + 1] - data[4 * (((y + 1) % n) * n + x) + 1])
        across += dx
        along += dy
        if (x === n - 1) seamX += dx
        if (y === n - 1) seamY += dy
      }
      expect(error).toBeLessThan(0.007)
      expect(seamX * n).toBeLessThan(across * 1.5)
      expect(seamY * n).toBeLessThan(along * 1.5)
      return { u: Math.sqrt(u) / n, v: Math.sqrt(v) / n, rough: rough / (255 * n * n) }
    })
    const [cloth, paper, vinyl, film, scrim] = surfaces
    expect(cloth.u).toBeGreaterThan(0.1)
    expect(cloth.v).toBeGreaterThan(0.1)
    expect(paper.u).toBeGreaterThan(paper.v * 1.25)
    expect(paper.v).toBeGreaterThan(vinyl.v)
    expect(vinyl.v).toBeGreaterThan(film.v)
    expect(paper.rough).toBeGreaterThan(cloth.rough)
    expect(cloth.rough).toBeGreaterThan(vinyl.rough)
    expect(cloth.rough).toBeGreaterThan(scrim.rough)
    expect(scrim.rough).toBeGreaterThan(vinyl.rough)
    expect(vinyl.rough).toBeGreaterThan(film.rough)
  })

  it('keeps both thread directions visible at display size, with a wider mesh under duct film', () => {
    // Project the normals onto each axis. At a 64-pixel footprint per tile
    // the dominant repeat must still be legible, even after averaging fibres.
    function threadCount(stock: TapeStock, axis: 0 | 1) {
      const map = tapeMaterial(stock, true).normalMap as THREE.DataTexture
      const { data, width: n } = map.image
      const line = new Float32Array(64)
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const bin = Math.floor(64 * (axis ? y : x) / n)
        line[bin] += (data[4 * (y * n + x) + axis] - 127.5) * 64 / (n * n)
      }
      let peak = 0, count = 0
      for (let k = 1; k < 32; k++) {
        let re = 0, im = 0
        line.forEach((value, i) => {
          re += value * Math.cos(2 * Math.PI * k * i / line.length)
          im += value * Math.sin(2 * Math.PI * k * i / line.length)
        })
        const amplitude = Math.hypot(re, im) * 2 / line.length
        if (amplitude > peak) { peak = amplitude; count = k }
      }
      expect(peak).toBeGreaterThan(4)
      return count
    }
    for (const axis of [0, 1] as const) {
      const gaffer = threadCount(stocks[0], axis)
      const duct = threadCount(stocks[4], axis)
      expect(duct).toBeGreaterThanOrEqual(10)
      expect(duct).toBeLessThan(gaffer)
      expect(gaffer).toBeLessThanOrEqual(22)
    }
  })

  it('reuses pixels without sharing UV transforms or allocating hero maps for thumbnails', () => {
    const first = tapeMaterial(stocks[0], false).normalMap as THREE.DataTexture
    const second = tapeMaterial({ ...stocks[0], color: [234, 232, 220] }, false).normalMap as THREE.DataTexture
    expect(first.image.width).toBeLessThanOrEqual(64)
    expect(second.image.data).toBe(first.image.data)
    first.repeat.set(10, 2)
    expect(second.repeat.toArray()).toEqual([1, 1])
  })
})
