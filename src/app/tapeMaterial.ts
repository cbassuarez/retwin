import * as THREE from 'three'
import type { TapeStock } from '../lib/tape'
import { tapeSurface } from './tapeSurface'
export { tapeTileSize } from './tapeSurface'

// Cache only the immutable pixels. Each roll owns its GPU resources, UV
// transforms and colour, so changing one product never alters another.
export function tapeMaterial(stock: TapeStock, hero: boolean) {
  const tile = tapeSurface(stock.finish, hero)
  function map(data: typeof tile.normal, colorSpace: THREE.ColorSpace = THREE.NoColorSpace) {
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
