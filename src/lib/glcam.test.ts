// The 3D twin overlay must draw each point where the solver projects it: same pose, same K.
import { describe, expect, it } from 'vitest'
import { project, type Intrinsics } from './camera'
import * as THREE from 'three'
import { attachRadialProjection, glPixel } from './glcam'
import type { Vec3 } from './linalg'
import { lookAt } from '../test/lookAt'

function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

describe('three.js overlay camera', () => {
  it('applies k1 and k2 about the off-centre optical axis for portrait and landscape', () => {
    const pose = lookAt([0.2, 1.5, 3.9], [0, 0, 0])
    for (const [width, height] of [[960, 540], [540, 960]]) {
      for (const [k1, k2] of [[-0.012, 0], [0.006, -0.004], [0, 0.018]]) {
        const K: Intrinsics = { fx: 705, fy: 712, cx: width / 2 + 3.1, cy: height / 2 - 4.7, k1, k2, width, height }
        for (const X of [[0, 0, 0], [-1.2, 0, 1.6], [1.35, 0.25, 0.85], [0, 1.5, 6]] as Vec3[]) {
          const pixel = glPixel(K, pose, X), expected = project(K, pose, X)
          if (!expected) { expect(pixel).toBeNull(); continue }
          expect(pixel![0]).toBeCloseTo(expected[0], 9)
          expect(pixel![1]).toBeCloseTo(expected[1], 9)
        }
      }
    }
  })

  it('shares lens coefficients across the depth, textured and lit shader paths', () => {
    const radial = new THREE.Uniform(new THREE.Vector2())
    const paths = [
      [new THREE.MeshBasicMaterial({ colorWrite: false }), THREE.ShaderLib.basic],
      [new THREE.MeshBasicMaterial({ map: new THREE.Texture() }), THREE.ShaderLib.basic],
      [new THREE.MeshLambertMaterial(), THREE.ShaderLib.lambert],
    ] as const
    for (const [material, source] of paths) {
      attachRadialProjection(material, radial)
      const shader = { vertexShader: source.vertexShader, uniforms: {} } as Parameters<THREE.Material['onBeforeCompile']>[0]
      material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
      expect(shader.uniforms.retwinRadial).toBe(radial)
      expect(shader.vertexShader).toContain('uniform vec2 retwinRadial;')
      expect(shader.vertexShader).toMatch(/#include <project_vertex>[\s\S]+gl_Position\.xy \+=/)
      radial.value.set(-0.01, 0.002)
      expect(shader.uniforms.retwinRadial.value.toArray()).toEqual([-0.01, 0.002])
    }
  })

  it('lands on the solver projection to 1e-6 px for random cameras, points and off-centre K', () => {
    const r = rng(7)
    let worst = 0, n = 0
    for (let i = 0; i < 200; i++) {
      const K: Intrinsics = { fx: 700 + 300 * r(), fy: 700 + 300 * r(), cx: 480 + 20 * (r() - 0.5), cy: 270 + 20 * (r() - 0.5), k1: 0, k2: 0, width: 960, height: 540 }
      const eye: Vec3 = [4 * (r() - 0.5), 2 * (r() - 0.5), 1.5 + 3 * r()]
      const pose = lookAt(eye, [0.5 * (r() - 0.5), 0.5 * (r() - 0.5), 0])
      for (let j = 0; j < 20; j++) {
        const X: Vec3 = [2 * (r() - 0.5), 2 * (r() - 0.5), 0.6 * (r() - 0.5)]
        const a = project(K, pose, X), b = glPixel(K, pose, X)
        if (!a) { expect(b).toBeNull(); continue }
        expect(b).not.toBeNull()
        worst = Math.max(worst, Math.hypot(a[0] - b![0], a[1] - b![1]))
        n++
      }
    }
    expect(n).toBeGreaterThan(3000)
    expect(worst).toBeLessThan(1e-6)
  })
})
