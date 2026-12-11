// Small, dependency-free linear algebra for registration math.
// Matrices are row-major number[][] unless noted. Mat3 is a flat row-major array.

export type Vec2 = [number, number]
export type Vec3 = [number, number, number]
export type Mat3 = number[] // length 9, row-major

export const v3 = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: (a: Vec3) => Math.hypot(a[0], a[1], a[2]),
  normalize: (a: Vec3): Vec3 => {
    const n = Math.hypot(a[0], a[1], a[2]) || 1
    return [a[0] / n, a[1] / n, a[2] / n]
  },
  lerp: (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
}

export const m3 = {
  identity: (): Mat3 => [1, 0, 0, 0, 1, 0, 0, 0, 1],
  mul: (a: Mat3, b: Mat3): Mat3 => {
    const r = new Array(9).fill(0)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]
    }
    return r
  },
  mulVec: (a: Mat3, v: Vec3): Vec3 => [
    a[0] * v[0] + a[1] * v[1] + a[2] * v[2],
    a[3] * v[0] + a[4] * v[1] + a[5] * v[2],
    a[6] * v[0] + a[7] * v[1] + a[8] * v[2],
  ],
  transpose: (a: Mat3): Mat3 => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]],
  det: (a: Mat3) =>
    a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]),
  inverse: (a: Mat3): Mat3 => {
    const d = m3.det(a)
    if (Math.abs(d) < 1e-300) throw new Error('singular 3x3')
    const i = 1 / d
    return [
      (a[4] * a[8] - a[5] * a[7]) * i, (a[2] * a[7] - a[1] * a[8]) * i, (a[1] * a[5] - a[2] * a[4]) * i,
      (a[5] * a[6] - a[3] * a[8]) * i, (a[0] * a[8] - a[2] * a[6]) * i, (a[2] * a[3] - a[0] * a[5]) * i,
      (a[3] * a[7] - a[4] * a[6]) * i, (a[1] * a[6] - a[0] * a[7]) * i, (a[0] * a[4] - a[1] * a[3]) * i,
    ]
  },
  fromCols: (c0: Vec3, c1: Vec3, c2: Vec3): Mat3 => [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[2], c1[2], c2[2]],
  col: (a: Mat3, j: number): Vec3 => [a[j], a[3 + j], a[6 + j]],
}

/** Rodrigues: rotation vector -> rotation matrix. */
export function expSO3(w: Vec3): Mat3 {
  const th = v3.norm(w)
  if (th < 1e-12) {
    return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1]
  }
  const k = v3.scale(w, 1 / th)
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c
  const [x, y, z] = k
  return [
    c + x * x * C, x * y * C - z * s, x * z * C + y * s,
    y * x * C + z * s, c + y * y * C, y * z * C - x * s,
    z * x * C - y * s, z * y * C + x * s, c + z * z * C,
  ]
}

/** Rotation matrix -> rotation vector. */
export function logSO3(R: Mat3): Vec3 {
  const tr = R[0] + R[4] + R[8]
  const cos = Math.min(1, Math.max(-1, (tr - 1) / 2))
  const th = Math.acos(cos)
  if (th < 1e-9) return [(R[7] - R[5]) / 2, (R[2] - R[6]) / 2, (R[3] - R[1]) / 2]
  if (Math.PI - th < 1e-6) {
    // Near 180 degrees: axis from the diagonal.
    const xx = Math.sqrt(Math.max(0, (R[0] + 1) / 2))
    const yy = Math.sqrt(Math.max(0, (R[4] + 1) / 2))
    const zz = Math.sqrt(Math.max(0, (R[8] + 1) / 2))
    let ax: Vec3 = [xx, Math.sign(R[1] || 1) * yy, Math.sign(R[2] || 1) * zz]
    ax = v3.normalize(ax)
    return v3.scale(ax, th)
  }
  const f = th / (2 * Math.sin(th))
  return [(R[7] - R[5]) * f, (R[2] - R[6]) * f, (R[3] - R[1]) * f]
}

/** Jacobi eigen-decomposition of a symmetric n x n matrix. Eigenvalues ascending. */
export function symEig(Ain: number[][]): { values: number[]; vectors: number[][] } {
  const n = Ain.length
  const A = Ain.map((r) => r.slice())
  const V = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0) as number))
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p][q] * A[p][q]
    if (off < 1e-30) break
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(A[p][q]) < 1e-300) continue
        const theta = (A[q][q] - A[p][p]) / (2 * A[p][q])
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
        const c = 1 / Math.sqrt(t * t + 1), s = t * c
        for (let k = 0; k < n; k++) {
          const akp = A[k][p], akq = A[k][q]
          A[k][p] = c * akp - s * akq
          A[k][q] = s * akp + c * akq
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p][k], aqk = A[q][k]
          A[p][k] = c * apk - s * aqk
          A[q][k] = s * apk + c * aqk
        }
        for (let k = 0; k < n; k++) {
          const vkp = V[k][p], vkq = V[k][q]
          V[k][p] = c * vkp - s * vkq
          V[k][q] = s * vkp + c * vkq
        }
      }
    }
  }
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => A[a][a] - A[b][b])
  return {
    values: idx.map((i) => A[i][i]),
    vectors: idx.map((i) => V.map((row) => row[i])), // each entry is an eigenvector
  }
}

/** Solve A x = b (A square) with partial pivoting. Returns null if singular. */
export function solve(Ain: number[][], bin: number[]): number[] | null {
  const n = Ain.length
  const A = Ain.map((r, i) => [...r, bin[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    if (Math.abs(A[p][c]) < 1e-18) return null
    ;[A[c], A[p]] = [A[p], A[c]]
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c]
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]
    }
  }
  const x = new Array(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = A[r][n]
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k]
    x[r] = s / A[r][r]
  }
  return x
}

/** Inverse of a symmetric positive (semi)definite matrix via eigen-decomposition, with a floor. */
export function invSym(A: number[][], floor = 1e-15): number[][] {
  const { values, vectors } = symEig(A)
  const n = A.length
  const out = Array.from({ length: n }, () => new Array(n).fill(0))
  for (let k = 0; k < n; k++) {
    const inv = 1 / Math.max(values[k], floor)
    const v = vectors[k]
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out[i][j] += inv * v[i] * v[j]
  }
  return out
}

/** Nearest rotation matrix to M (polar decomposition), det = +1. */
export function nearestRotation(M: Mat3): Mat3 {
  const Mt = m3.transpose(M)
  const MtM = m3.mul(Mt, M)
  const { values, vectors } = symEig([
    [MtM[0], MtM[1], MtM[2]],
    [MtM[3], MtM[4], MtM[5]],
    [MtM[6], MtM[7], MtM[8]],
  ])
  // (M^T M)^{-1/2}
  const S = new Array(9).fill(0)
  for (let k = 0; k < 3; k++) {
    const inv = 1 / Math.sqrt(Math.max(values[k], 1e-18))
    const v = vectors[k]
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i * 3 + j] += inv * v[i] * v[j]
  }
  let R = m3.mul(M, S)
  if (m3.det(R) < 0) {
    // Flip the axis with the smallest singular value.
    const v = vectors[0]
    const F = [1 - 2 * v[0] * v[0], -2 * v[0] * v[1], -2 * v[0] * v[2], -2 * v[1] * v[0], 1 - 2 * v[1] * v[1], -2 * v[1] * v[2], -2 * v[2] * v[0], -2 * v[2] * v[1], 1 - 2 * v[2] * v[2]]
    R = m3.mul(R, F)
  }
  return R
}

export function matMul(A: number[][], B: number[][]): number[][] {
  const n = A.length, m = B[0].length, k = B.length
  const out = Array.from({ length: n }, () => new Array(m).fill(0))
  for (let i = 0; i < n; i++) for (let p = 0; p < k; p++) {
    const a = A[i][p]
    if (a === 0) continue
    for (let j = 0; j < m; j++) out[i][j] += a * B[p][j]
  }
  return out
}

export function transpose(A: number[][]): number[][] {
  return A[0].map((_, j) => A.map((r) => r[j]))
}

/** Seeded PRNG (mulberry32) so tests and the simulator are reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const gauss = () => {
    const u = Math.max(next(), 1e-12), v = next()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }
  return { next, gauss, range: (lo: number, hi: number) => lo + (hi - lo) * next() }
}
