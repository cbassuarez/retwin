// Sessions are stored as Eclipse Ditto-shaped Things (thingId, policyId, attributes, features),
// so a session can later be synced to a Ditto server unchanged. Mesh files and photos are
// never part of the Thing: they stay in this browser's IndexedDB, referenced by blob id.
import type { Intrinsics } from './camera'
import type { Mat3, Vec3 } from './linalg'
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
  keyFit?: {
    feature: string; center: Vec3; normal: Vec3; radius?: number; rmsM: number; coverageDeg: number; points: number
    /** The scan's own floor in key coordinates (m below the key centre is negative); null if none found. */
    floorY?: number | null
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
  /** Tape-measured deviation from the drawn line (m). */
  measured: number
  at: string
}

export interface LayoutLine {
  id: string
  label: string
  plane: 'wall' | 'floor'
  pts: Vec3[]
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
        principal?: { dx: number; dy: number; sigma: number; angle: number; calibrated: boolean }
      }
    }
    site: {
      properties: {
        tapeWidth: number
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
    checks: { properties: { entries: TapeCheck[]; trust: number } }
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
    attributes: { name: name ?? p.name, profileId: p.id, createdAt: now, updatedAt: now, units: 'in', notes: '' },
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

/** Learned trust factor: how much to inflate predicted error so shop checks fall inside it. */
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
  if (t?.definition !== 'retwin:session:1.0.0' || !t.thingId || !t.features?.key) throw new Error('This file is not a retwin session.')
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

export function trustFromChecks(entries: TapeCheck[]): number {
  if (entries.length < 3) return 1
  const ratios = entries.map((e) => e.measured / Math.max(e.predicted, 1e-4)).sort((a, b) => a - b)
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
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export const store = {
  async listSessions(): Promise<SessionThing[]> {
    const all = await tx<SessionThing[]>('things', 'readonly', (s) => s.getAll() as IDBRequest<SessionThing[]>)
    return all.sort((a, b) => b.attributes.updatedAt.localeCompare(a.attributes.updatedAt))
  },
  async saveSession(thing: SessionThing) {
    thing.attributes.updatedAt = new Date().toISOString()
    await tx('things', 'readwrite', (s) => s.put(structuredClone(thing)))
  },
  async deleteSession(thingId: string) {
    await tx('things', 'readwrite', (s) => s.delete(thingId))
  },
  async putBlob(id: string, blob: Blob) {
    await tx('blobs', 'readwrite', (s) => s.put(blob, id))
  },
  async getBlob(id: string): Promise<Blob | undefined> {
    return tx<Blob | undefined>('blobs', 'readonly', (s) => s.get(id) as IDBRequest<Blob | undefined>)
  },
  async deleteBlob(id: string) {
    await tx('blobs', 'readwrite', (s) => s.delete(id))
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
