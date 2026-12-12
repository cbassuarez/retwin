import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Box3, Points, Vector3 } from 'three'
import { cameraTwin } from './cameraTwin'
import { exampleExhibit, phoneExhibit, restoreExhibit } from './exampleExhibit'
import { lineLength } from './layout'
import { loadScanFiles, trianglesInFrame } from './loaders'
import { makePhoneLink, readPhoneLink } from './phoneLink'
import { roomGuide } from './roomGuide'
import { newSession, parseSession, resetStartTags, setFloor } from './session'
import { unitlessOBJ } from './sourceFile'
import { importTransfer, phonePlan } from './transfer'

async function exhibitSession() {
  const { scan, files, triangles, choices: [choice] } = await exampleExhibit()
  const session = newSession('wall', scan.meta.name)
  const { toKey, wallFit, contours } = choice
  const meta = { ...scan.meta, toKey, wallFit, section: {cut:.0508} }
  session.features.twin.properties.scans.push(meta)
  session.features.layout.properties.lines = contours.map((pts, i) => ({
    id:'s'+i, label:meta.name+' · '+(i+1), plane:'floor', pts, source:'twin-section', scanId:meta.id,
  }))
  setFloor(session, 48 * .0254)
  resetStartTags(session, .15)
  return {scan:{...scan,meta}, files, triangles, session, contours}
}

describe('the opening exhibit', () => {
  beforeEach(() => { vi.stubGlobal('ProgressEvent', class extends Event {}) })
  afterEach(() => { vi.unstubAllGlobals() })

  it('places the sculpture on a four-corner tape run at actual scale', async () => {
    const { scan, files, triangles, session, contours } = await exhibitSession()
    expect(unitlessOBJ(await files[0].text())).toBe(false)
    expect(triangles().length).toBe(scan.meta.triangles * 9)
    expect(contours).toHaveLength(1)
    expect(contours[0]).toHaveLength(5)
    expect(contours[0][0]).toEqual(contours[0][4])
    expect(lineLength(contours[0])).toBeCloseTo(4)
    const saved = parseSession(JSON.stringify(session))
    const plan = roomGuide(saved)!
    expect(plan.corners).toHaveLength(4)
    expect(plan.runs).toHaveLength(1)
    for (const edge of plan.runs[0].band) {
      expect(edge).toHaveLength(5)
      expect(edge[4]).toEqual(edge[0])
    }
    expect(plan.width).toBeCloseTo(1.25)
    expect(plan.depth).toBeCloseTo(.75)
    const sent = parseSession(await phonePlan(saved).text())
    expect(sent.features.twin.properties.scans[0].blobs).toEqual([])
    expect(roomGuide(sent)?.runs[0].band).toEqual(plan.runs[0].band)
    const floorY = -saved.features.site.properties.floorToCenter
    const view = cameraTwin(plan, {scan, floorY})
    expect(view.source).toBe('gaussian')
    expect(view.styles).toEqual(['splat','surface','wireframe'])
    const points = view.group.children.find(o => o instanceof Points)!
    const box = new Box3().setFromObject(points)
    expect(box.min.y).toBeCloseTo(0)
    expect(box.max.y).toBeCloseTo(1.57)
    expect(box.getCenter(new Vector3()).x).toBeCloseTo(0)
    expect(box.getCenter(new Vector3()).z).toBeCloseTo(0)
    const { position, color } = points.geometry.attributes
    let cobalt = 0, citron = 0
    for (let i=0; i<position.count; i++) {
      if (position.getY(i) <= .75) continue
      if (color.getZ(i) > .2 && color.getX(i) < .05) cobalt++
      if (color.getY(i) > .4 && color.getZ(i) < .05) citron++
    }
    expect(cobalt).toBeGreaterThan(1000)
    expect(citron).toBeGreaterThan(1000)
    view.dispose()
  })

  it('regenerates only the matching built-in source after a real QR transfer', async () => {
    const {session, triangles} = await exhibitSession()
    const link = await makePhoneLink(phonePlan(session), 'https://retwin.app/')
    const plan = await readPhoneLink(new URL(link!.url).hash)
    const field = await importTransfer(plan, [], async () => { throw Error('Unexpected local file lookup') })
    const original = structuredClone(field)
    const scan = phoneExhibit(field)!
    expect(field).toEqual(original)
    expect(scan.meta.blobs).toEqual([])
    expect(trianglesInFrame(scan.object)).toEqual(triangles())
    const view = cameraTwin(roomGuide(field)!, {scan, floorY:-field.features.site.properties.floorToCenter})
    expect(view.source).toBe('gaussian')
    view.dispose()
    expect(phoneExhibit(session)).toBeUndefined()
    expect(phoneExhibit(plan)).toBeUndefined()

    for (const change of ['upload', 'name', 'cut', 'wall', 'placement', 'point', 'files', 'triangles']) {
      const copy = structuredClone(field)
      const [meta] = copy.features.twin.properties.scans
      const [line] = copy.features.layout.properties.lines
      if (change === 'upload') meta.id = line.scanId = 'scan-0123456789abcdef'
      if (change === 'name') meta.name = 'Another exhibit'
      if (change === 'cut') meta.section!.cut += .001
      if (change === 'wall') meta.wallFit!.start[2] += .001
      if (change === 'placement') meta.toKey![3] += .001
      if (change === 'point') line.pts[1][0] += .001
      if (change === 'files') meta.blobs = session.features.twin.properties.scans[0].blobs
      if (change === 'triangles') meta.triangles++
      expect(phoneExhibit(copy), change).toBeUndefined()
    }
  })

  it('rebuilds the same Gaussian layer once and leaves a namesake upload alone', async () => {
    const { files, scan, triangles } = await exampleExhibit()
    const { object } = await loadScanFiles(files)
    const text = await files[0].text()
    const upload = new File([text.replace('0.62500','0.62600')], files[0].name)
    await restoreExhibit([upload], object)
    expect(object.children).toHaveLength(1)
    await restoreExhibit(files, object)
    await restoreExhibit(files, object)
    expect(object.children).toHaveLength(2)
    const source = (scan.object.children[1] as Points).geometry
    const restored = (object.children[1] as Points).geometry
    for (const [name, attr] of Object.entries(source.attributes)) {
      const actual = restored.attributes[name].array
      expect(actual.length).toEqual(attr.array.length)
      expect(actual.every((v,i) => Number.isFinite(v) && v === attr.array[i])).toBe(true)
    }
    expect(trianglesInFrame(object)).toEqual(triangles())
  })
})
