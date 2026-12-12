import { expect, it, vi } from 'vitest'
import * as i18n from '../i18n'
import { newSession, type ScanMeta } from '../lib/session'
import { scaleNotice } from '../lib/sourceScale'
import { sourceNotice } from './sourceNotice'

it('keeps a missing floor or conflicting dimensions visible across scan order changes', () => {
  const s = newSession('wall')
  const scans = s.features.twin.properties.scans
  const add = (reviewNote: string) => {
    const scan: ScanMeta = {
      id: String(scans.length), name: 'Room', triangles: 1, visible: true, blobs: [], reviewNote,
    }
    scans.push(scan)
  }
  expect(sourceNotice(s)).toBeUndefined()
  add('Inspect the north wall.')
  expect(sourceNotice(s)).toBe('Inspect the north wall.')
  add(scaleNotice)
  expect(sourceNotice(s)).toBe(scaleNotice)
  add('Source measurements disagree. Preview only.')
  expect(sourceNotice(s)).toBe('Source measurements disagree. Preview only.')
  add('Source floor missing. Preview only.')
  expect(sourceNotice(s)).toBe('Source floor missing. Preview only.')
  scans.reverse()
  expect(sourceNotice(s)).toBe('Source floor missing. Preview only.')
})

it('localizes known warnings only and skips blank custom notes', () => {
  const s = newSession('wall')
  const scans = s.features.twin.properties.scans
  const scan = { name: 'Room', triangles: 1, visible: true, blobs: [] }
  const translate = vi.spyOn(i18n, 't').mockImplementation(text => `translated ${text}`)
  try {
    scans.push({ ...scan, id: 'a', reviewNote: '   ' })
    expect(sourceNotice(s)).toBeUndefined()
    scans.push({ ...scan, id: 'b', reviewNote: 'Inspect the north wall.' })
    expect(sourceNotice(s)).toBe('Inspect the north wall.')
    expect(translate).not.toHaveBeenCalled()
    scans.push({ ...scan, id: 'c', reviewNote: scaleNotice })
    expect(sourceNotice(s)).toBe(`translated ${scaleNotice}`)
  } finally {
    translate.mockRestore()
  }
})
