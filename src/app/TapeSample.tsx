import { useEffect, useRef } from 'react'
import type { TapeStock } from '../lib/tape'
import { tapeSurface } from './tapeSurface'

// Small cuts from one backing. A side light picks up the same grain, weave
// and gloss as the roll. No additional WebGL contexts or texture downloads.
export function TapeSample({ stock, fraction }: { stock: TapeStock; fraction: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { finish, color, colorName } = stock
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const { width, height } = canvas
    const surface = tapeSurface(finish, true)
    const cut = ctx.createImageData(width, height)
    const torn = finish === 'crepe' || finish === 'cloth' || finish === 'scrim'
    for (let y = 0; y < height; y++) {
      const start = torn ? Math.round(2 + 1.1 * Math.sin(y * 3) + Math.sin(y * .4)) : 0
      const end = torn ? width - Math.round(2 + Math.cos(y * .35) + Math.sin(y * 2)) : width
      for (let x = start; x < end; x++) {
        const pixel = (y * width + x) * 4
        const index = (y * surface.size + x) * 4
        const light = (surface.normal[index] - 128) * .44 - (surface.normal[index+1] - 128) * .22
        const gloss = 1 - surface.roughness[index] / 255
        const gleam = gloss * Math.exp(-(((x - y * .25) / width - .68) ** 2) * 38)
        const edge = y === 0 ? 20 : y === height - 1 ? -26 : 0
        for (let i = 0; i < 3; i++) {
          cut.data[pixel+i] = color[i] * (surface.albedo[index] / 255 - .045 + .08 * x / width)
            + light + edge + gleam * 36
        }
        cut.data[pixel+3] = colorName === 'Transparent' ? 112 : 255
      }
    }
    ctx.putImageData(cut, 0, 0)
  }, [color, finish, colorName, fraction])
  return <span className="sample-strip" aria-hidden="true">
    <canvas ref={ref} width={180} height={Math.round(78 * fraction)}
      className={colorName === 'Transparent' ? 'clear-tape' : undefined} />
  </span>
}
