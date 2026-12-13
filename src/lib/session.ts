import type { RoomDrawing } from './roomDrawing'
import type { NativePlacement } from './nativePlacement'
import { regionalUnits } from './units'
import type { FloorMap } from './floorMap'
// Sessions are stored as Eclipse Ditto-shaped Things (thingId, policyId, attributes, features),
// so a session can later be synced to a Ditto server unchanged. Mesh files and photos are
// never part of the Thing: they stay in this browser's IndexedDB, referenced by blob id.
import type { Intrinsics } from './camera'
import type { PrincipalOffset } from './fieldDisplay'
import { planId, planRevision, validHandoff, type Handoff } from './lineage'
import type { Mat3, Vec3 } from './linalg'
import { planSafetyIssue } from './planSafety'
import { profileById, type Tolerance } from './profiles'
import type { KeyScene, TagPlacement } from './scene'
import type { LaneSide, TapeStock } from './tape'

export const DITTO_NAMESPACE = 'retwin'

export interface ScanMeta {
  id: string
  name: string
  /** Blob ids in IndexedDB (mesh + material + textures). */
  blobs: { id: string; name: string; size: number; type: string }[]
  triangles: number
  /** Native-frame -> key-frame transform (row-major 4x4), once keyed. */
  toKey?: number[]
  /** Two selected points on a level floor seam, ordered from left to right. */
  wallFit?: { start: Vec3; end: Vec3; span: number }
  /** Section above the scan floor, and an optional plumb measurement of the original rim centre. Metres. */
  section?: { cut: number; sourceHeight?: number; contact?: boolean }
  reviewNote?: string
  /** Optional physical distances at the original section. Never used for placement or field grading. */
  sourceDimensions?: import('./sourceDimensions').SourceDimensions
  /** Uniform model adjustment. The original geometry remains in local storage. */
  sourceScale?: import('./sourceScale').SourceScale
  keyFit?: {
    feature: string; center: Vec3; normal: Vec3; radius?: number; rmsM: number; coverageDeg: number; points: number
    /** The scan's own floor in key coordinates (m below the key centre is negative); null if none found. */
    floorY?: number | null
    /** Vertical spread (p90 minus p10) of nearby horizontal surfaces. */
    floorSpread?: number
    /** A user-specified dimension on the fitted face. All lengths are metres. */
    calibration?: { rawDiameter: number; diameter: number; scale: number }
    /** How one-sided the scan is about the key plane: 0 = even (side unknown), 1 = all one side. */
    sideBalance?: number
  }
  visible: boolean
}

export interface TapeCheck {
  id: string
  label: string
  /** Where the line/point is in key coordinates. */
  X: Vec3
  plane: 'wall' | 'floor'
  /** Predicted 95% radius at check time (m). */
  predicted: number
  /** Frozen values at observation. Legacy files only stored the unscaled prediction. */
  displayed?: number
  greenLimit?: number
  lineId?: string
  /** Scene and guide as observed. Absent on legacy checks. */
  basis?: string
  /** Keep the calibration at capture even if a later walk updates it. */
  calibration?: SessionThing['features']['camera']['properties']
  /** Tape-measured deviation from the drawn line (m). */
  measured: number
  /** Explicit attestation that this mark was independent of the fit. */
  independent?: boolean
  at: string
}

export interface LayoutLine {
  id: string
  label: string
  plane: 'wall' | 'floor'
  pts: Vec3[]
  scanId?: string
  source: 'twin-section' | 'manual' | 'profile'
  /**
   * How the tape goes down on this line: the lane's side of the line (the line is the tape edge
   * that is measured to; 'center' straddles it), the stock, and for open lines a point on the
   * 'inside' side. Missing: centred on the session's stock.
   */
  lane?: { side: LaneSide; stockId?: string; towards?: Vec3 }
}

export interface SessionThing {
  thingId: string
  policyId: string
  definition: 'retwin:session:1.0.0'
  attributes: {
    name: string
    profileId: string
    createdAt: string
    updatedAt: string
    units: 'in' | 'mm'
    notes: string
    handoff?: Handoff
    /** Last time this session was exported to a file (backup when storage is not persistent). */
    exportedAt?: string
  }
  features: {
    key: { properties: { scene: KeyScene; tolerance: Tolerance } }
    tagMap: { properties: { tags: TagPlacement[]; surveyedAt?: string } }
    camera: {
      properties: {
        hfovDeg: number; intrinsics?: Intrinsics; calibrated: boolean; focalSigma: number
        /**
         * Calibrated optical-centre offset, as fractions of the image's long side, with its 1-sigma.
         * Measured in the processing image at one screen orientation (`angle`, degrees); the offset
         * turns with the phone, so it is used only at that orientation.
         */
        principal?: PrincipalOffset & { sigma: number; angle: number; calibrated: boolean }
      }
    }
    site: {
      properties: {
        tapeWidth: number
        floorMap?: FloorMap
        nativePlacement?: NativePlacement
        roomDrawing?: RoomDrawing
        diameters: { deg0?: number; deg45?: number; deg90?: number }
        floorToCenter: number
        roomSide: 'cave' | 'gallery' | 'n/a'
        /** Stock the key and the layout lanes are taped with (src/lib/tape.ts id, or 'measured'). */
        tapeStockId?: string
        /** The user's own measured stock, when tapeStockId is 'measured'. */
        customStock?: TapeStock
        /** Calipered roll width (m); overrides the stock's nominal width for the key. */
        measuredTapeWidth?: number
      }
    }
    twin: { properties: { scans: ScanMeta[]; datumToKey?: Mat3; overlay?: TwinOverlaySetting } }
    checks: { properties: { entries: TapeCheck[]; trust: number; cycle?: string } }
    layout: { properties: { lines: LayoutLine[] } }
  }
}

export function uid(prefix = '') {
  const b = new Uint8Array(8)
  crypto.getRandomValues(b)
  return prefix + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}

export function newSession(profileId: string, name?: string): SessionThing {
  const p = profileById(profileId)
  const id = uid()
  const now = new Date().toISOString()
  return {
    thingId: `${DITTO_NAMESPACE}:${id}`,
    policyId: `${DITTO_NAMESPACE}:${id}`,
    definition: 'retwin:session:1.0.0',
    attributes: { name: name ?? p.name, profileId: p.id, createdAt: now, updatedAt: now, units: regionalUnits(), notes: '' },
    features: {
      key: { properties: { scene: structuredClone(p.scene), tolerance: { ...p.tolerance } } },
      tagMap: { properties: { tags: structuredClone(p.scene.tags) } },
      camera: { properties: { hfovDeg: 68, calibrated: false, focalSigma: 0.02 } },
      site: {
        properties: {
          tapeWidth: p.scene.shapes[0]?.tapeWidth ?? 0.048,
          diameters: {},
          floorToCenter: p.scene.floorToCenter,
          roomSide: p.roomSide,
        },
      },
      twin: { properties: { scans: [] } },
      checks: { properties: { entries: [], trust: 1 } },
      layout: { properties: { lines: [] } },
    },
  }
}

/** Seed tags sit 50 mm beyond the outer edge. A print or size change
 * invalidates the old survey. Field copies take these updated seeds too. */
export function resetStartTags(s: SessionThing, size?: number) {
  const scene = s.features.key.properties.scene
  const sh = scene.shapes[0]
  const extra = sh.style === 'exact' || sh.edge === 'outer' ? 0 : sh.tapeWidth * (sh.edge === 'center' ? 0.5 : 1)
  for (const tag of scene.tags) {
    if (size) tag.size = size
    const offset = sh.size / 2 + extra + 0.05 + tag.size / 2
    if (tag.id === 0) tag.center = [0, offset, 0]
    if (tag.id === 1) tag.center = [offset, 0, 0]
  }
  s.features.tagMap.properties = { tags: structuredClone(scene.tags) }
}

/** Move every floor feature together. Keep historical observations at their original positions. */
export function setFloor(s: SessionThing, height: number) {
  if (!Number.isFinite(height) || height <= 0) return
  const f = s.features
  const old = -f.site.properties.floorToCenter
  f.site.properties.floorToCenter = f.key.properties.scene.floorToCenter = height
  for (const scan of f.twin.properties.scans) {
    if (scan.wallFit && scan.toKey) scan.toKey[7] += -height - old
  }
  // Floor tag X/Z come from intersecting camera rays with this plane. Moving
  // just Y would keep a biased survey, even after a reset to the seed map.
  if (old !== -height) {
    for (const map of [f.key.properties.scene, f.tagMap.properties]) {
      map.tags = map.tags.filter((t) => t.plane !== 'floor' || t.status !== 'surveyed')
      for (const t of map.tags) if (t.plane === 'floor') t.center[1] = -height
    }
    if (!f.tagMap.properties.tags.some((t) => t.status === 'surveyed')) delete f.tagMap.properties.surveyedAt
  }
  for (const l of f.layout.properties.lines) {
    if (l.plane === 'floor') {
      for (const p of l.pts) p[1] = -height
      if (l.lane?.towards) l.lane.towards[1] = -height
    } else if (l.source === 'profile' && l.id === 'plumb') {
      for (const p of l.pts) if (p[1] === old) p[1] = -height
    }
  }
}

/** A handoff is a new job on a different camera. Preserve geometry, including tape side.
 * Strip local blob references, field observations and the old room's measured tag positions. */
export function fieldCopy(s: SessionThing) {
  const copy = structuredClone(s)
  const fresh = newSession(s.attributes.profileId)
  copy.thingId = copy.policyId = fresh.thingId
  copy.attributes.handoff = { kind: 'field', planId: planId(s), revision: planRevision(s) }
  copy.attributes.createdAt = copy.attributes.updatedAt = fresh.attributes.createdAt
  delete copy.attributes.exportedAt
  const f = copy.features
  delete f.site.properties.floorMap
  delete f.site.properties.nativePlacement
  delete f.site.properties.roomDrawing
  f.camera = fresh.features.camera
  f.checks = fresh.features.checks
  f.tagMap = { properties: { tags: structuredClone(f.key.properties.scene.tags) } }
  for (const scan of f.twin.properties.scans) scan.blobs = []
  return copy
}

/** The export file: the Thing only. Meshes and photos stay in this browser, referenced by blob id. */
/** The 3D twin overlay on the work view. Absent in older sessions: see twinOverlay(). */
export interface TwinOverlaySetting {
  show: boolean
  /** 0.05–0.9 */
  opacity: number
}

export function twinOverlay(s: SessionThing): TwinOverlaySetting {
  return s.features.twin.properties.overlay ?? { show: true, opacity: 0.4 }
}

export function serializeSession(s: SessionThing): string {
  return JSON.stringify(s, null, 2)
}

/** Parse an export file. Throws a user-facing message when the file is not a retwin session. */
export function parseSession(text: string): SessionThing {
  let t: SessionThing
  try {
    t = JSON.parse(text) as SessionThing
  } catch {
    throw new Error('This file is not a retwin session (not JSON).')
  }
  const problem = planSafetyIssue(t)
  if (problem) throw new Error('This file is not a retwin session that can be opened safely. ' + problem)
  if (!validHandoff(t)) throw new Error('This plan or report has changed. Export a new copy from the original device.')
  return t
}

/**
 * Prepare an imported session for this browser. Scan references whose blobs this browser still
 * holds are kept (re-importing your own backup keeps its scans); the rest are cleared, so the
 * Twin step asks for the file again instead of pointing at data that is not here.
 */
export async function attachImported(t: SessionThing, hasBlob: (id: string) => Promise<boolean>): Promise<SessionThing> {
  const copy = structuredClone(t)
  for (const m of copy.features.twin.properties.scans) {
    const held = await Promise.all(m.blobs.map((b) => hasBlob(b.id)))
    if (!held.every(Boolean)) m.blobs = []
  }
  return copy
}

/** Independent marks must be at least 100 mm apart, even across two intersecting guides.
 * Anchor each location at its first mark so repeated captures cannot move it. */
export const CHECK_SPACING = 0.1
export function checkLocations(entries: TapeCheck[]) {
  const groups: TapeCheck[][] = []
  for (const e of entries) {
    const group = groups.find(([p]) => Math.hypot(p.X[0] - e.X[0], p.X[1] - e.X[1], p.X[2] - e.X[2]) < CHECK_SPACING - 1e-9)
    if (group) group.push(e)
    else groups.push([e])
  }
  return groups
}

export function trustFromChecks(entries: TapeCheck[]): number {
  const groups = checkLocations(entries)
  if (groups.length < 3) return 1
  const ratios = groups.map((group) =>
    group.reduce((max, e) => Math.max(max, e.measured / Math.max(e.predicted, 1e-4)), 0)
  ).sort((a, b) => a - b)
  const q95 = ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * 0.95))]
  return Math.max(1, Math.min(10, q95))
}

// ---------------------------------------------------------------------------
// IndexedDB
// ---------------------------------------------------------------------------

const DB = 'retwin'
const VERSION = 1

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('things')) db.createObjectStore('things', { keyPath: 'thingId' })
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs')
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode)
    const req = fn(t.objectStore(store))
    t.oncomplete = () => { db.close(); resolve(req.result) }
    t.onabort = () => { db.close(); reject(t.error ?? req.error) }
  })
}

// Commit the files and their session together. A quota failure leaves neither.
export async function saveLayout(thing:SessionThing, files:File[]) {
  const blobs = thing.features.twin.properties.scans[0]?.blobs ?? []
  if (blobs.length !== files.length) throw new Error('Scan files are incomplete.')
  await writeSession(thing.thingId, null, thing, files.map((file,i)=>({ id:blobs[i].id, file })))
}

export type ScanWrite = {id:string;file:File}

// One transaction checks freshness, saves or deletes, and releases only
// unreferenced scan files. Transactions over the same stores serialize across
// tabs. An older tab cannot overwrite a field reading or resurrect a deletion.
const conflict = 'This job changed or was removed in another window. Export your local changes separately, then reload the latest job.'
async function writeSession(id: string, expected: string | null, next?: SessionThing, files: ScanWrite[] = []) {
  const db = await open()
  try {
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(['things', 'blobs'], 'readwrite')
      const things = t.objectStore('things')
      let failure: unknown
      const abort = (error: unknown) => { failure = error; t.abort() }
      t.oncomplete = () => resolve()
      t.onabort = () => reject(failure ?? t.error ?? Error('Local storage stopped the write.'))
      const request = things.get(id)
      request.onsuccess = () => {
        try {
          const old: SessionThing | undefined = request.result
          if (expected === null ? old !== undefined : !old || old.attributes.updatedAt !== expected) {
            abort(Error(conflict))
            return
          }
          if (next) {
            if (old?.attributes.handoff?.kind === 'report') {
              abort(Error('A field report is read only.'))
              return
            }
            const blobs = t.objectStore('blobs')
            const refs = next.features.twin.properties.scans.flatMap(scan => scan.blobs)
            const attached = new Map(files.map(({id,file}) => [id,file]))
            const mismatch = Error('Scan file and layout disagree. Choose the scan again.')
            if (attached.size !== files.length || new Set(refs.map(b => b.id)).size !== refs.length) {
              abort(mismatch)
              return
            }
            for (const meta of refs) {
              const matches = (file?: File) => file && meta.size === file.size && meta.name === file.name
              const file = attached.get(meta.id)
              if (file) {
                if (!matches(file)) { abort(mismatch); return }
                blobs.add(file, meta.id)
                attached.delete(meta.id)
              } else {
                // A shared file may have disappeared since the import preview.
                // Check its metadata in the same transaction as the new reference.
                const found = blobs.get(meta.id)
                found.onsuccess = () => { if (!matches(found.result)) abort(mismatch) }
              }
            }
            if (attached.size) { abort(mismatch); return }
            // Distinguish two writes committed within the same millisecond.
            const now = Date.now()
            next.attributes.updatedAt = new Date(Math.max(now, expected ? Date.parse(expected) + 1 : now)).toISOString()
            things.put(next)
          } else things.delete(id)
          const removed = new Set(old?.features.twin.properties.scans.flatMap(m => m.blobs.map(b => b.id)))
          for (const m of next?.features.twin.properties.scans ?? []) for (const b of m.blobs) removed.delete(b.id)
          if (!removed.size) return
          const rest = things.openCursor()
          rest.onsuccess = () => {
            const cursor = rest.result
            if (cursor) {
              for (const m of (cursor.value as SessionThing).features.twin.properties.scans)
                for (const b of m.blobs) removed.delete(b.id)
              if (removed.size) cursor.continue()
              return
            }
            for (const blob of removed) t.objectStore('blobs').delete(blob)
          }
        } catch (error) { abort(error) }
      }
    })
    // Only announce committed changes. Listeners reread the database so
    // delivery order and a tab's own announcements cannot replace evidence.
    try {
      const channel = new BroadcastChannel('retwin-session')
      channel.postMessage(id)
      channel.close()
    } catch { /* Focus and foreground changes still check the saved version. */ }
  } finally { db.close() }
}

/** Serial per-open writer. Refreshing the Home list must never advance this
 * window's expected version to another window's newer copy. */
export class SessionWriter {
  private tail = Promise.resolve()
  private expected: string
  private readonly id: string
  constructor(session: SessionThing) {
    this.id = session.thingId
    this.expected = session.attributes.updatedAt
  }
  watch(onConflict: (message: string) => void) {
    let active = true
    const check = () => {
      if (!active || document.hidden) return
      // Queue behind our own writes, then compare to the version for this
      // exact open job. Never use a refreshed Home list as the baseline.
      const verify = this.tail.then(async () => {
        if (!active) return
        const saved = await tx<SessionThing | undefined>('things', 'readonly', s => s.get(this.id))
        if (active && saved?.attributes.updatedAt !== this.expected) onConflict(conflict)
      })
      this.tail = verify.catch(e => { if (active) onConflict(storageErrorMessage(e)) })
    }
    let channel: BroadcastChannel | undefined
    try {
      channel = new BroadcastChannel('retwin-session')
      channel.onmessage = e => { if (e.data === this.id) check() }
    } catch { /* Some privacy modes disable cross-tab notifications. */ }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    check()
    return () => {
      active = false
      channel?.close()
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
    }
  }
  save(snapshot: SessionThing, files: ScanWrite[] = []) {
    if (snapshot.thingId !== this.id) return Promise.reject(Error(conflict))
    const next = structuredClone(snapshot)
    const attachments = files.map(({id,file})=>({id,file}))
    const saved = this.tail.then(async () => {
      await writeSession(this.id, this.expected, next, attachments)
      this.expected = next.attributes.updatedAt
      snapshot.attributes.updatedAt = this.expected
    })
    // A temporary error (for example a full disk) may be retried. The failed
    // write never advances the expected version.
    this.tail = saved.catch(() => {})
    return saved
  }
}

export const store = {
  async listSessions(): Promise<SessionThing[]> {
    const all = await tx<SessionThing[]>('things', 'readonly', (s) => s.getAll() as IDBRequest<SessionThing[]>)
    return all.sort((a, b) => b.attributes.updatedAt.localeCompare(a.attributes.updatedAt))
  },
  async saveSession(thing: SessionThing, previous?: SessionThing) {
    if (previous && previous.thingId !== thing.thingId) throw Error(conflict)
    await writeSession(thing.thingId, previous?.attributes.updatedAt ?? null, thing)
  },
  async deleteSession(thing: SessionThing) {
    await writeSession(thing.thingId, thing.attributes.updatedAt)
  },
  async getBlob(id: string): Promise<Blob | undefined> {
    return tx<Blob | undefined>('blobs', 'readonly', (s) => s.get(id) as IDBRequest<Blob | undefined>)
  },
  async getMeta<T>(key: string): Promise<T | undefined> {
    return tx<T | undefined>('meta', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>)
  },
  async setMeta(key: string, value: unknown) {
    await tx('meta', 'readwrite', (s) => s.put(value, key))
  },
}

/** How much this origin is using and may use, in bytes (estimates, browser dependent). */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.()
    return e && e.quota ? { usage: e.usage ?? 0, quota: e.quota } : null
  } catch {
    return null
  }
}

/** A storage failure in words a person can act on. */
export function storageErrorMessage(e: unknown): string {
  const name = e instanceof DOMException ? e.name : e instanceof Error ? e.name : ''
  if (name === 'QuotaExceededError' || /quota/i.test(String((e as Error)?.message ?? e)))
    return 'This browser has no more storage for retwin. Export this session. Then delete the sessions and scans that you do not need.'
  if (name === 'InvalidStateError' || name === 'UnknownError')
    return 'This browser does not keep data (private windows do this). Use a normal window. Export the session to keep it.'
  return `The app cannot save: ${e instanceof Error ? e.message : String(e)}`
}

export function needsExport(s: SessionThing, persistent: boolean) {
  if (persistent) return false
  const f = s.features
  const hasWork = f.checks.properties.entries.length > 0 || f.twin.properties.scans.some((m) => m.toKey) || f.tagMap.properties.tags.some((t) => t.status === 'surveyed')
  if (!hasWork) return false
  const at = s.attributes.exportedAt ? Date.parse(s.attributes.exportedAt) : 0
  return Date.parse(s.attributes.updatedAt) - at > 60_000
}

/** Request persistent storage so iOS is less likely to evict saved sessions and scans. */
export async function requestPersistence() {
  try {
    return (await navigator.storage?.persist?.()) ?? false
  } catch {
    return false
  }
}

// The roll picker replaces one shared roll. Imported guides can spell out
// that same stock ID or inherit it. Never overwrite a mixed set of guides.
export function canReplaceLayoutStock(d:SessionThing) {
  const prior = d.features.site.properties.tapeStockId
  return !d.features.layout.properties.lines.some(l=>l.lane?.stockId && l.lane.stockId !== prior)
}

export function replaceLayoutStock(d:SessionThing, stock:TapeStock, options?:{preserveReference:boolean}) {
  if (!canReplaceLayoutStock(d)) return
  for (const line of d.features.layout.properties.lines) if (line.lane?.stockId) line.lane.stockId = stock.id
  // In a locked field job the reference and printed tag positions already
  // exist. Only the guide material changes.
  if (options?.preserveReference) setGuideStock(d,stock)
  else setStock(d,stock)
}

function setGuideStock(d:SessionThing, st:TapeStock) {
  const sp = d.features.site.properties
  sp.tapeStockId = st.id
  if (st.family === 'Measured') { sp.customStock = st; sp.measuredTapeWidth = st.width } else sp.measuredTapeWidth = undefined
  sp.tapeWidth = st.width
}

export function setStock(d: SessionThing, st: TapeStock) {
  setGuideStock(d,st)
  const previousWidth = d.features.key.properties.scene.shapes[0]?.tapeWidth
  for (const sh of d.features.key.properties.scene.shapes) {
    sh.color = [...st.color]
    if (sh.style === 'exact') continue
    sh.tapeWidth = st.width
    sh.tapeWidthSigma = st.widthSigma
    sh.edgeRag = st.edgeRag
    sh.stockId = st.id
  }
  if (previousWidth !== d.features.key.properties.scene.shapes[0]?.tapeWidth) resetStartTags(d)
}
