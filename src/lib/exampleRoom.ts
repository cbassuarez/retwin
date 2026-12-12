// Meters, Y up. The open front is intentional. Both the product guide
// and Setup's real OBJ import use this same outline in the same order.
export const examplePath = [
  [-2, 2.4],
  [-2, 0],
  [2, 0],
  [2, 1.45],
  [1.25, 1.45],
  [1.25, 2.4],
] as const

export const exampleHeight = 2.8

// Whole centimeters keep the ruler and the six corners in exact agreement.
export const turns = [0]
for (let i = 1; i < examplePath.length; i++) {
  const [x, z] = examplePath[i], [px, pz] = examplePath[i - 1]
  turns.push(turns[i - 1] + Math.round(100 * Math.hypot(x - px, z - pz)))
}
export const perimeter = turns[turns.length - 1]

export function tracedPath(distance: number): Array<readonly [number, number]> {
  const end = turns.findIndex(d => d >= distance)
  if (end === 0) return [examplePath[0]]
  if (end < 0) return [...examplePath]
  const [x, z] = examplePath[end - 1]
  const amount = (distance - turns[end - 1]) / (turns[end] - turns[end - 1])
  const [tx, tz] = examplePath[end]
  return [...examplePath.slice(0, end), [x + (tx - x) * amount, z + (tz - z) * amount]]
}

export function exampleRoomObj() {
  // A downloaded example returns through the normal file picker. Keep
  // its scale and orientation explicit there, just as in the built-in demo.
  const lines = ['# units: meters', '# up axis: Y']
  for (const [x, z] of examplePath) lines.push('v ' + x + ' 0 ' + z, 'v ' + x + ' ' + exampleHeight + ' ' + z)
  examplePath.slice(1).forEach((_, i) => lines.push('f ' + [1, 3, 4, 2].map(j => i * 2 + j).join(' ')))
  lines.push('f 3 5 7', 'f 3 7 9', 'f 3 9 1', 'f 1 9 11')
  return lines.join('\n')
}

export function exampleRoomFile() {
  return new File([exampleRoomObj()], 'Example room.obj', { type: 'text/plain' })
}
