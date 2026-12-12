// Shared app context passed to the inspector panels.
import type * as THREE from 'three'
import type { Profile } from '../lib/profiles'
import type { KeyScene } from '../lib/scene'
import type { ScanMeta, ScanWrite, SessionThing } from '../lib/session'
import type { ScoredFeature } from '../lib/twinfit'
import type { Vec3 } from '../lib/linalg'
import type { FieldStatus, Source } from './FieldStage'

export interface Proposal extends ScoredFeature {
  edgePoints: Vec3[]
}

export interface LiveScan {
  meta: ScanMeta
  /** Scan in its native frame. */
  object: THREE.Group
  proposals?: Proposal[]
  /** Which side of the key plane the scanned room is on (sign along the feature normal). */
  massSide?: 1 | -1
  /** How one-sided the scan is about the key plane: 0 = even (side unknown), 1 = all one side. */
  sideBalance?: number
  busy?: string
  error?: string
}

export interface AppCtx {
  session: SessionThing
  profile: Profile
  scene: KeyScene
  status: FieldStatus | null
  source: Source
  units: 'in' | 'mm'
  patch: (fn: (draft: SessionThing) => void) => void
  /** Resolve after IndexedDB confirms the write. The change must be deterministic. */
  commit: (fn: (draft: SessionThing) => void, files?: ScanWrite[]) => Promise<void>
  scans: LiveScan[]
  setScans: (fn: (s: LiveScan[]) => LiveScan[]) => void
  openTagSheet: () => void
  /** Put one tag back to seed (or out of the map) and forget its survey views. */
  resurveyTag: (id: number) => void
}

/** Display <-> metres. */
export { metres as toM, fromMetres as fromM } from '../lib/units'
