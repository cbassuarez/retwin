import { intrinsicsFromHfov } from './camera'
import type { Vec2 } from './linalg'

interface Size { width: number; height: number }

export interface PrincipalOffset {
  dx: number
  dy: number
  origin?: 'image-center'
}

/** Older sessions measured offsets from (W/2, H/2) in sensor-index
 * coordinates. Convert once, preserving the measured optical axis. */
export function centeredOffset(pr: PrincipalOffset | null, longSide: number) {
  const shift = pr && !pr.origin ? 0.5 / longSide : 0
  return { dx: (pr?.dx ?? 0) + shift, dy: (pr?.dy ?? 0) + shift }
}

/** Image samples lie at integer indices. A centred camera points halfway
 * between samples 0 and W-1, including when its dimensions are even. */
export function fieldIntrinsics(width: number, height: number, hfov: number, principal: PrincipalOffset | null = null) {
  const K = intrinsicsFromHfov(width, height, hfov)
  const L = Math.max(width, height)
  const { dx, dy } = centeredOffset(principal, L)
  return { ...K, cx: (width - 1) / 2 + dx * L, cy: (height - 1) / 2 + dy * L }
}

/** CSS object-fit: contain uses the original video aspect ratio. The detector
 * works on a resized image with integer dimensions, so its X/Y scales can
 * differ slightly. The centre of sample (0, 0) is half a sample from the edge. */
export function fieldViewport(image: Size, box: Size, aspect = image.width / image.height) {
  const height = Math.min(box.height, box.width / aspect)
  const width = height * aspect
  const left = (box.width - width) / 2, top = (box.height - height) / 2
  const sx = width / image.width, sy = height / image.height
  const x0 = left + sx / 2, y0 = top + sy / 2
  const screen = ([u, v]: Vec2): Vec2 => [x0 + u * sx, y0 + v * sy]
  return { left, top, width, height, sx, sy, x0, y0, screen }
}
