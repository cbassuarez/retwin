import * as THREE from 'three'
import type { TapeFinish, TapeStock } from '../lib/tape'

// Metres. U follows the roll, V goes across it. Each hero texel spans 0.125 mm.
export const tapeTileSize = 0.032

type Tile = ReturnType<typeof makeTile>
const tiles = new Map<string, Tile>()
const finishRoughness: Record<TapeFinish, number> = { cloth: 0.59, scrim: 0.4, crepe: 0.77, vinyl: 0.34, film: 0.23 }

function makeTile(finish: TapeFinish, hero: boolean) {
  const coated = finish === 'scrim'
  const woven = coated || finish === 'cloth'
  const size = hero ? 256 : woven ? 64 : 32
  const pitch = tapeTileSize * 1000 / size
  const height = new Float32Array(size * size)
  const normal = new Uint8Array(height.length * 4)
  const roughness = new Uint8Array(normal.length)
  const albedo = new Uint8Array(normal.length)
  const matte = finishRoughness[finish]
  let seed = 17489
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0) / 2147483648

  // Independent, periodic fields. The warped coordinates can cross any edge.
  function noise(cols: number, rows: number) {
    const values = new Float32Array(cols * rows)
    for (let i = 0; i < values.length; i++) values[i] = random()
    return (x: number, y: number) => {
      const u = x * cols / size, v = y * rows / size
      const a = Math.floor(u), b = Math.floor(v)
      const left = a < 0 ? cols + a : a >= cols ? a - cols : a
      const bottom = b < 0 ? rows + b : b >= rows ? b - rows : b
      const right = left + 1 === cols ? 0 : left + 1
      const top = bottom + 1 === rows ? 0 : bottom + 1
      const dx = u - a, dy = v - b
      const t = dx * dx * (3 - 2 * dx), s = dy * dy * (3 - 2 * dy)
      const lo = values[bottom * cols + left] * (1 - t) + values[bottom * cols + right] * t
      const hi = values[top * cols + left] * (1 - t) + values[top * cols + right] * t
      return lo + s * (hi - lo)
    }
  }
  const cloud = noise(9, 9)
  const grain = hero ? noise(96, 96) : noise(16, 16)
  const drift = noise(13, 7)
  const wander = woven ? noise(4, 5) : null
  const paper = hero && finish === 'crepe' ? { folds: noise(34, 10), fibres: noise(110, 48) } : null
  function grey(data: Uint8Array, i: number, intensity: number) {
    data[i] = data[i + 1] = data[i + 2] = Math.round(255 * Math.min(1, Math.max(0, intensity)))
    data[i + 3] = 255
  }

  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x
    const patch = cloud(x, y), speckle = grain(x, y), fleck = random()
    let gloss: number, dye: number
    if (wander) {
      // The broad crosshatch is the relief of the bundles under the
      // coating. Give both runs a continuous trough, with one thread
      // crossing over the other on alternating picks. Individual fibres
      // are much finer and disappear first at viewing distance.
      const u = (coated ? 12 : 16) * x / size + .09 * patch + .18 * wander(x, y) + .29
      const v = (coated ? 16 : 18) * y / size + .1 * drift(x, y) + .16 * wander(y, x) + .32
      const across = Math.sin(Math.PI * u), along = Math.sin(Math.PI * v)
      const a = across * across, b = along * along
      const warp = b * (2 - b), weft = a * (2 - a)
      const over = across * along
      const crown = .51 * warp + .49 * weft + .14 * over * (warp - weft)
      if (coated) {
        // The continuous film smooths over the gaps and takes a tighter reflection.
        height[i] = (.135 + .018 * patch) * crown + .006 * speckle + .003 * fleck
        gloss = .072 * (crown - .6) - .023 * speckle + .028 * patch
        dye = .948 + .052 * crown + .005 * speckle + .006 * fleck
      } else {
        const fibre = hero ? .5 * (Math.cos(8 * Math.PI * v) * warp + Math.cos(8 * Math.PI * u) * weft) : 0
        height[i] = (.164 + .026 * patch) * crown + .009 * fibre + .018 * speckle + .009 * fleck
        gloss = .16 * (crown - .6) - .06 * speckle + .038 * patch + .03 * fibre
        dye = .928 + .072 * crown + .011 * fibre + .012 * speckle + .009 * fleck
      }
    } else if (!hero) {
      // A yarn is much smaller than a thumbnail pixel. Keep the broad variation
      // only, without ever building a large tile for the stock catalogue.
      height[i] = matte * (0.025 * patch + 0.04 * speckle)
      gloss = 0.03 * patch
      dye = 1 - 0.03 * matte + 0.008 * speckle
    } else if (paper) {
      // Crosswise creases break up and bend along the paper. Finer strands
      // have their own spacing so the folds never turn into regular fluting.
      const bend = drift(x, y)
      const ridge = 1 - Math.abs(paper.folds(x + 2.6 * patch + 0.8 * speckle, y + 2 * bend))
      const crease = ridge * ridge * ridge
      const strand = paper.fibres(x + 1.4 * bend, y + 1.2 * patch)
      height[i] = (0.088 + 0.019 * bend) * crease + 0.024 * strand + 0.019 * speckle + 0.009 * fleck
      gloss = 0.09 * (crease - 0.42) + 0.06 * patch - 0.06 * strand
      dye = 0.958 + 0.042 * crease + 0.028 * strand + 0.018 * fleck
    } else {
      // Fine embossed vinyl and a much smoother calendered film.
      const relief = finish === 'vinyl' ? 1 : 0.32
      height[i] = relief * (0.012 * patch + 0.006 * speckle + 0.002 * fleck)
      gloss = relief * (0.025 * patch + 0.035 * speckle + 0.012 * fleck)
      dye = 1 - relief * (0.008 - 0.006 * speckle - 0.003 * fleck)
    }
    grey(roughness, 4 * i, matte - gloss)
    grey(albedo, 4 * i, dye)
  }

  // Tangent normals from wrapped central differences in millimetres.
  // DataTexture rows start at V=0, so increasing row means increasing V.
  const mask = size - 1
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = 4 * (y * size + x)
    const nx = (height[y * size + ((x - 1) & mask)] - height[y * size + ((x + 1) & mask)]) / (2 * pitch)
    const ny = (height[((y - 1) & mask) * size + x] - height[((y + 1) & mask) * size + x]) / (2 * pitch)
    const nz = 1 / Math.sqrt(1 + nx * nx + ny * ny)
    normal[i] = Math.round((1 + nx * nz) * 127.5)
    normal[i + 1] = Math.round((1 + ny * nz) * 127.5)
    normal[i + 2] = Math.round((1 + nz) * 127.5)
    normal[i + 3] = 255
  }
  return { size, normal, roughness, albedo }
}

// Cache only the immutable pixels. Each roll owns its GPU resources, UV
// transforms and colour, so changing one product never alters another.
export function tapeMaterial(stock: TapeStock, hero: boolean) {
  const key = stock.finish + (hero ? '-hero' : '-thumb')
  const tile = tiles.get(key) ?? makeTile(stock.finish, hero)
  tiles.set(key, tile)
  function map(data: Tile['normal'], colorSpace: THREE.ColorSpace = THREE.NoColorSpace) {
    const texture = new THREE.DataTexture(data, tile.size, tile.size)
    texture.colorSpace = colorSpace
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping
    texture.magFilter = THREE.LinearFilter
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.anisotropy = hero ? 8 : 1
    texture.needsUpdate = true
    return texture
  }
  const [r, g, b] = stock.color
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace),
    map: map(tile.albedo, THREE.SRGBColorSpace),
    normalMap: map(tile.normal),
    normalMapType: THREE.TangentSpaceNormalMap,
    roughness: 1,
    roughnessMap: map(tile.roughness),
    side: THREE.DoubleSide,
  })
}
