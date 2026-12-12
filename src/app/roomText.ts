import { layoutNextLine, layoutWithLines, prepareWithSegments } from '@chenglou/pretext'

// The diagram's viewBox is 510 units wide. Set real, selectable HTML into
// its stepped outline. The loupe occupies a different part of each line.
export function roomText() {
  const cache = new Map<string, ReturnType<typeof prepareWithSegments>>()
  function paragraph(copy: string, font: number) {
    const key = font + copy
    if (!cache.has(key)) cache.set(key, prepareWithSegments(copy, font + 'px "IBM Plex Sans"'))
    return cache.get(key)!
  }

  return (copy: string, width: number, cx: number, cy: number) => {
    const scale = width / 510
    const font = Math.min(21, Math.max(16, Math.round(scale * 18.5)))
    const leading = Math.round(font * 1.35)
    const prepared = paragraph(copy, font)
    const lines: { left: number; text: string }[] = []
    let cursor
    // Use the wider side of the circle. Measure the closest point to the
    // entire line box, including ascenders and descenders.
    const start = 36
    for (let y = start; y + leading / scale <= 223; y += leading / scale) {
      const bottom = y + leading / scale
      const dy = Math.max(0, cy - bottom, y - cy)
      const half = Math.sqrt(Math.max(0, 79 ** 2 - dy ** 2))
      let left = 24, right = bottom > 126 ? 305 : 376
      if (half) {
        if (cx < 190) left = Math.max(left, cx + half)
        else right = Math.min(right, cx - half)
      }
      const line = layoutNextLine(prepared, (right - left) * scale - 1, cursor)
      if (!line) break
      lines.push({ left: (left + 68) * scale, text: line.text })
      cursor = line.end
    }
    // Below this width some corners leave room for only one or two
    // words per line. Keep the caption in one place as the lens moves.
    const inside = width >= 330 && lines.length > 0 && !layoutNextLine(prepared, width, cursor)
    if (inside) return { inside, lines, font, leading, top: (start + 60) * scale }

    // On a narrow screen balance the caption below the drawing instead
    // of shrinking the letters to fit the room.
    const normal = layoutWithLines(prepared, width - 2, leading)
    let balanced = normal
    for (let w = width - 6; w > .68 * width; w -= 4) {
      const trial = layoutWithLines(prepared, w, leading)
      if (trial.lineCount > normal.lineCount) break
      balanced = trial
    }
    return { inside, lines: balanced.lines.map(line => ({ left: 0, text: line.text })), font, leading, top: 0 }
  }
}
