import { describe, expect, it, vi } from 'vitest'
import { intrinsicsFromHfov } from './camera'
import { FieldFrames, MAX_FRAME_AGE_MS, stableLock } from './fieldFrames'
import { KeyTracker } from './keying'
import { newSession, resetStartTags, setFloor } from './session'
import type { KeyWorkerIn } from '../worker/key.worker'

describe('live frame freshness', () => {
  it('requires a steady pose even on a straight move with five good solves', () => {
    expect(stableLock(4, 6)).toBe(false)
    expect(stableLock(7, 1)).toBe(false)
    expect(stableLock(8, 2)).toBe(false)
    expect(stableLock(9, 3)).toBe(true)
  })

  it('counts one image once and measures its lifetime from exposure, including worker time', () => {
    const frames = new FieldFrames()
    const first = frames.begin(1.2, 100)!
    expect(frames.begin(1.3, 200)).toBeUndefined()
    expect(frames.receive(first, 450)).toBe(100)
    expect(frames.expiresAt).toBe(100 + MAX_FRAME_AGE_MS)
    for (let i = 0; i < 5; i++) expect(frames.begin(1.2, 460 + i)).toBeUndefined()
    const next = frames.begin(1.3, 470)!
    expect(frames.receive(next, 480)).toBe(470)
  })

  it('drops a late solve and never bridges an expired lock when browser timers pause', () => {
    const frames = new FieldFrames()
    expect(frames.receive(frames.begin(1, 100)!, 100 + MAX_FRAME_AGE_MS)).toBeNull()
    expect(frames.receive(frames.begin(2, 800)!, 830)).toBe(800)
    const resumed = frames.begin(3, 3000)!
    expect(frames.receive(resumed, 3010)).toBeNull()
    frames.reset()
    expect(frames.begin(3, 3020)).toBeUndefined()
    expect(frames.receive(frames.begin(4, 3100)!, 3120)).toBe(3100)
  })

  it('ignores replies for previous geometry without releasing a pending fresh frame', () => {
    const frames = new FieldFrames()
    const old = frames.begin(0, 1)!
    frames.reset()
    expect(frames.begin(0, 2)).toBeUndefined()
    const current = frames.begin(1, 3)!
    expect(frames.receive(old, 4)).toBeUndefined()
    expect(frames.begin(2, 5)).toBeUndefined()
    expect(frames.receive(current, 6)).toBe(3)
    frames.reset(true)
    expect(frames.begin(1, 7)).toBeDefined()
  })

  it('keeps a still photo available for inspection', () => {
    const frames = new FieldFrames()
    expect(frames.receive(frames.begin(null, 1)!, 10000)).toBe(1)
    expect(frames.expiresAt).toBe(Infinity)
  })
})

describe('floor survey invalidation', () => {
  it('keeps wall tags and drops biased floor observations only when the height changes', () => {
    const session = newSession('wall')
    const f = session.features
    const map = f.tagMap.properties
    map.tags[0].status = 'surveyed'
    const wall = structuredClone(map.tags[0])
    const height = f.site.properties.floorToCenter
    map.tags.push({ ...wall, id: 10, plane: 'floor', center: [1, -height, 2] })
    f.key.properties.scene.tags.push(structuredClone(map.tags.at(-1)!))
    for (const value of [height, NaN, 0]) setFloor(session, value)
    expect(map.tags.some((t) => t.id === 10)).toBe(true)
    setFloor(session, height + 0.0254)
    expect(map.tags).toContainEqual(wall)
    expect(map.tags.some((t) => t.id === 10)).toBe(false)
    resetStartTags(session)
    expect(f.tagMap.properties.tags.some((t) => t.id === 10)).toBe(false)
  })

  it('clears the worker survey before it can restore an old floor tag', async () => {
    const worker = { onmessage: (_event: { data: KeyWorkerIn }) => {}, postMessage: vi.fn() }
    vi.stubGlobal('self', worker)
    const setScene = vi.spyOn(KeyTracker.prototype, 'setScene')
    try {
      await import('../worker/key.worker')
      const scene = newSession('wall').features.key.properties.scene
      worker.onmessage({ data: { type: 'init', K: intrinsicsFromHfov(960, 540, 68), scene } })
      const tracker = setScene.mock.instances[0] as KeyTracker
      tracker.survey.set(10, {
        id: 10, plane: 'floor', size: null, centers: [[1, -scene.floorToCenter, 2]],
        angles: [], sides: [], views: [], poseSig: [], scaleSig: [],
      })
      worker.onmessage({ data: { type: 'scene', scene: structuredClone(scene) } })
      expect(tracker.survey.has(10)).toBe(true)
      worker.onmessage({ data: { type: 'scene', scene: { ...scene, floorToCenter: scene.floorToCenter + 0.0254 } } })
      expect(tracker.survey.size).toBe(0)
      expect(worker.postMessage).not.toHaveBeenCalled()
    } finally {
      setScene.mockRestore()
      vi.unstubAllGlobals()
    }
  })
})
