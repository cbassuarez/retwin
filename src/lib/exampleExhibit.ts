import {
  BufferAttribute, BufferGeometry, Color, type Group, Mesh, Points, PointsMaterial,
  Quaternion, ShapeUtils, Vector2, Vector3,
} from 'three'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import type { LiveScan } from '../app/ctx'
import { floorContours } from './footprint'
import { loadScanFiles, trianglesInFrame } from './loaders'
import type { Placement } from './preparation'
import { profileById } from './profiles'
import { uid, type SessionThing } from './session'

const fileName = 'Example exhibit.obj'
const width = 1.25, depth = .75
const cut = .0508
const scanPrefix = 'scan-exhibit-v1-'

// A small edition of the Return mark, in two planes on a gallery plinth.
// Store just the colored solid. The presentation layer can be regenerated
// from its triangles, leaving the saved source useful in any OBJ viewer.
function exhibitOBJ() {
  const lines = ['# Retwin exhibit 1', '# units: meters', 's off']
  let offset = 1
  function prism(outline: number[][], center: number, thickness: number, ink: number) {
    const color = new Color(ink).convertLinearToSRGB().toArray().map(c => c.toFixed(5)).join(' ')
    const n = outline.length
    for (const z of [center + thickness / 2, center - thickness / 2]) {
      for (const [x, y] of outline) lines.push('v ' + [x,y,z].map(v => v.toFixed(5)).join(' ') + ' ' + color)
    }
    const face = (...ids: number[]) => lines.push('f ' + ids.map(i => offset + i).join(' '))
    for (const [i,j,k] of ShapeUtils.triangulateShape(outline.map(([x,y]) => new Vector2(x,y)), [])) {
      face(i,j,k)
      face(k+n,j+n,i+n)
    }
    for (let i = 0; i < n; i++) {
      const j = (i+1) % n
      face(i,i+n,j+n,j)
    }
    offset += n*2
  }
  function block(w: number, d: number, y: number, top: number, ink: number) {
    prism([[-w/2,y],[w/2,y],[w/2,top],[-w/2,top]], 0, d, ink)
  }
  block(width, depth, 0, .10, 0x172439)
  block(1.16, .66, .10, .54, 0xdce4ef)
  block(1.16, .66, .54, .56, 0x172439)
  block(1.20, .70, .56, .61, 0xf7fafc)
  // Stainless supports meet the diagonal cuts at the foot of each return.
  for (const [x,z] of [[7,-.08],[31,.08]]) {
    const left = (x-33) * .015
    prism([[left,.61],[left+.03,.61],[left+.03,.73],[left,.70]], z, .056, 0x8291a3)
  }
  const mark = (path: number[][]) => path.map(([x,y]) => [(x-32)*.015, .61+(64-y)*.015])
  prism(mark([[0,64],[14,50],[14,14],[50,14],[64,0],[18,0],[0,18]]), -.08, .22, 0x0059bd)
  prism(mark([[24,64],[38,50],[38,38],[50,38],[64,24],[24,24]]), .08, .22, 0xbef21a)
  return lines.join('\n') + '\n'
}

// Sample the OBJ's flat faces at a constant physical density. Align the
// thin axis of every Gaussian with its face normal to keep the miters sharp.
function splats(mesh: Mesh) {
  const { position, color } = mesh.geometry.attributes
  const geometry = new BufferGeometry()
  const triangles = []
  let count = 0
  for (let i = 0; i < position.count; i += 3) {
    const a = new Vector3().fromBufferAttribute(position, i)
    const ab = new Vector3().fromBufferAttribute(position, i+1).sub(a)
    const ac = new Vector3().fromBufferAttribute(position, i+2).sub(a)
    const normal = new Vector3().crossVectors(ab,ac)
    const samples = Math.ceil(.5 * normal.length() / .015 ** 2)
    triangles.push({a, ab, ac, normal: normal.normalize(), samples, ink: new Color().fromBufferAttribute(color, i)})
    count += samples
  }
  function attribute(key: string, stride: number) {
    const data = new Float32Array(count * stride)
    geometry.setAttribute(key, new BufferAttribute(data, stride))
    return data
  }
  const xyz = attribute('position',3), rgb = attribute('color',3)
  const scale = attribute('splatScale',3), rotation = attribute('splatRotation',4)
  attribute('splatOpacity',1).fill(.94)
  const lamp = new Vector3(-.42,.95,.80).normalize()
  const axis = new Vector3(0,0,1), p = new Vector3()
  const radii = [.014, .014, .002]
  let index = 0
  for (const {a,ab,ac,normal,samples,ink} of triangles) {
    const q = new Quaternion().setFromUnitVectors(axis, normal)
    ink.multiplyScalar(.52 + .75 * Math.max(0, normal.dot(lamp)))
    for (let j = 0; j < samples; j++, index++) {
      // Stratify by area and use a golden-ratio sequence across each strip.
      const u = Math.sqrt((j+.5)/samples), v = (j * .61803398875 + .5) % 1
      p.copy(a).addScaledVector(ab, u*(1-v)).addScaledVector(ac, u*v)
      p.toArray(xyz, 3*index)
      ink.toArray(rgb, 3*index)
      q.toArray(rotation, 4*index)
      scale.set(radii, 3*index)
    }
  }
  return new Points(geometry, new PointsMaterial({vertexColors:true, size:.015}))
}

export async function restoreExhibit(files: File[], object: Group) {
  if (files.length !== 1 || files[0].name !== fileName) return
  const source = exhibitOBJ()
  // Compare the entire source, even for a user file with the same name.
  if (files[0].size !== source.length || await files[0].text() !== source) return
  addLayer(object)
}

function addLayer(object: Group) {
  const mesh = object.children[0]
  if (object.children.length === 1 && mesh instanceof Mesh) object.add(splats(mesh))
}

// Register the back edge in the same wall frame used by imported plans.
function placement(object: Group, height: number): Placement {
  const toKey = [1,0,0,0, 0,1,0,-height, 0,0,1,depth/2, 0,0,0,1]
  return {
    wallFit: { start: [-width/2,0,-depth/2], end: [width/2,0,-depth/2], span: width },
    toKey, contours: floorContours(trianglesInFrame(object,toKey), -height, -height, cut),
  }
}

// A phone plan carries no source files. Only the versioned built-in ID and
// its complete, unmodified section can opt into a local reconstruction.
export function phoneExhibit(session: SessionThing): LiveScan | undefined {
  const { twin, site, layout } = session.features
  const [meta] = twin.properties.scans
  const [line] = layout.properties.lines
  if (session.attributes.handoff?.kind !== 'field' || session.attributes.profileId !== 'wall' ||
      twin.properties.scans.length !== 1 || twin.properties.datumToKey || !meta.visible ||
      !meta.id.startsWith(scanPrefix) || !/^[a-f0-9]{16}$/.test(meta.id.slice(scanPrefix.length)) ||
      meta.name + '.obj' !== fileName || meta.blobs.length || meta.keyFit || !meta.wallFit ||
      meta.sourceScale || meta.sourceDimensions || meta.reviewNote ||
      meta.section?.cut !== cut || meta.section.sourceHeight != null || meta.section.contact ||
      layout.properties.lines.length !== 1 || line.scanId !== meta.id ||
      line.plane !== 'floor' || line.source !== 'twin-section' || line.pts.length !== 5) return

  const object = new OBJLoader().parse(exhibitOBJ())
  const mesh = object.children[0]
  if (!(mesh instanceof Mesh) || mesh.geometry.attributes.position.count !== meta.triangles * 3) return
  const expected = placement(object, site.properties.floorToCenter)
  const wall = meta.wallFit
  const original = expected.wallFit!
  if (JSON.stringify([meta.toKey,wall.start,wall.end,wall.span,line.pts]) !==
      JSON.stringify([expected.toKey,original.start,original.end,original.span,expected.contours[0]])) return
  addLayer(object)
  return {meta, object}
}

/** Give a wall session the exhibit and its section line, as "Try an example" does.
 * Its phone plan rebuilds the exhibit on the phone (phoneExhibit). */
export function setExhibit(session: SessionThing) {
  const object = new OBJLoader().parse(exhibitOBJ())
  const mesh = object.children[0] as Mesh
  const { toKey, wallFit, contours } = placement(object, session.features.site.properties.floorToCenter)
  const id = uid(scanPrefix), name = fileName.replace(/\.obj$/, '')
  session.features.twin.properties.scans = [{
    id, name, visible: true, triangles: mesh.geometry.attributes.position.count / 3, blobs: [], toKey, wallFit, section: { cut },
  }]
  session.features.layout.properties.lines = [{
    id: uid('s'), label: name + ' · 1', plane: 'floor', source: 'twin-section', scanId: id, pts: contours[0],
  }]
}

export async function exampleExhibit() {
  const files = [new File([exhibitOBJ()], fileName, { type: 'model/obj' })]
  const { name, object, triangles: count } = await loadScanFiles(files)
  addLayer(object)
  const scan: LiveScan = {
    object,
    meta: {
      id: uid(scanPrefix), name, visible: true, triangles: count,
      blobs: files.map(({name, size, type}) => ({ id: uid('blob-'), name, size, type })),
    },
  }
  const triangles = (toKey?: number[]) => trianglesInFrame(object, toKey)
  const choices = [placement(object, profileById('wall').scene.floorToCenter)]
  return { files, scan, triangles, choices, reference: false as const, example: true as const }
}
