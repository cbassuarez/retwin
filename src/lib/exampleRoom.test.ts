import { describe, expect, it } from 'vitest'
import { exampleHeight, examplePath, exampleRoomFile, exampleRoomObj, perimeter, tracedPath, turns } from './exampleRoom'
import { unitlessOBJ } from './sourceFile'

describe('the room shared by About and the planner', () => {
  it('keeps all six floor points and the open front in the actual OBJ', async () => {
    const file = exampleRoomFile()
    expect(file.name).toBe('Example room.obj')
    expect(await file.text()).toBe(exampleRoomObj())
    expect(unitlessOBJ(await file.text())).toBe(false)
    const records = exampleRoomObj().split('\n')
    const vertices = records.filter(l => l.startsWith('v ')).map(l => l.split(' ').slice(1).map(Number))
    expect(vertices).toEqual(examplePath.flatMap(([x, z]) => [[x, 0, z], [x, exampleHeight, z]]))
    const walls = records.filter(l => /^f( \d+){4}$/.test(l))
    expect(walls).toHaveLength(5)
    expect(walls.at(-1)).toBe('f 9 11 12 10')
  })

  it('draws each leg at its real length, including the short return', () => {
    expect(turns).toEqual([0, 240, 640, 785, 860, 955])
    expect(perimeter).toBe(955)
    turns.forEach((turn, i) => expect(tracedPath(turn)).toEqual(examplePath.slice(0, i + 1)))
    expect(tracedPath(440).at(-1)).toEqual([0, 0])
    expect(tracedPath(835).at(-1)).toEqual([1.5, 1.45])
    expect(tracedPath(-1)).toEqual([examplePath[0]])
    expect(tracedPath(956)).toEqual(examplePath)
  })
})
