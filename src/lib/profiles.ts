// Profiles: what we are modelling. Each profile carries the key scene (shapes + seed tags),
// the tolerance budget for the tape-line heatmap, and the feature priors the scorer uses.
import type { KeyScene, TapeShape } from './scene'

const IN = 0.0254

export interface FeaturePrior {
  /** Feature id the scorer looks for on the twin, e.g. "bezel". */
  id: string
  label: string
  kind: 'circle' | 'plane' | 'line' | 'corner'
  /** Expected size (m): circle diameter, line length. */
  expected?: number
  /** Relative tolerance on `expected` for a match. */
  sizeTol?: number
  /** Orientation prior for the feature's plane normal. */
  orientation?: 'vertical' | 'horizontal' | 'any'
  /** Importance weight in the ranking (0..1). */
  weight: number
  why: string
}

export interface Tolerance {
  /** 95% error radius at or below this is green (m). */
  green: number
  /** ... at or below this is yellow; above is red. */
  yellow: number
}

export interface Profile {
  id: string
  name: string
  blurb: string
  scene: KeyScene
  tolerance: Tolerance
  /** Which side of the wall the phone is on, relative to the twin. */
  roomSide: 'cave' | 'gallery' | 'n/a'
  priors: FeaturePrior[]
  /** Setup steps shown in the tutorial rail. */
  steps: string[]
}

const BLUE_TAPE: [number, number, number] = [64, 118, 196]

export function tutorialSquare(): TapeShape {
  return {
    id: 'square',
    label: '1 ft square',
    kind: 'square',
    center: [0, 0],
    size: 12 * IN,
    rotation: 0,
    tapeWidth: 1.88 * IN,
    edge: 'outer',
    key: true,
    color: BLUE_TAPE,
  }
}

export const PROFILES: Profile[] = [
  {
    id: 'tutorial',
    name: 'Tutorial · 1 ft square',
    blurb: 'A 12 in taped square and one printed tag. Use it to learn the procedure. Then compare the lines with a tape measure.',
    scene: {
      floorToCenter: 1.2,
      shapes: [tutorialSquare()],
      tags: [{ id: 0, size: 0.15, plane: 'wall', center: [0, 6 * IN + 0.05 + 0.075, 0], angle: 0, status: 'approx', sigma: 0.03 }],
    },
    tolerance: { green: 0.25 * IN, yellow: 0.75 * IN },
    roomSide: 'n/a',
    priors: [
      { id: 'square', label: 'Taped square', kind: 'corner', expected: 12 * IN, sizeTol: 0.03, orientation: 'vertical', weight: 1, why: 'Four long straight edges give the position, scale and rotation.' },
    ],
    steps: [
      'Tape a 12 in square on a wall, 12 in from outer edge to outer edge. Put the centre approximately 4 ft above the floor.',
      'Print tag 0 at 150 mm. Check the bar with a ruler.',
      'Attach tag 0 upright, approximately 2 in above the tape of the square.',
      'Point the phone at the square. Hold it still until the status shows Aligned.',
      'Move from side to side until the app measures the tag. Then check a line with a tape measure.',
    ],
  },
  {
    id: 'mba-bezel',
    name: 'MBA Tiny Drifters · 84 in bezel',
    blurb: 'Cave-side mockup, aligned to the 84 in bezel circle. The tape is outside the circle.',
    scene: {
      floorToCenter: 61 * IN,
      shapes: [
        {
          id: 'bezel',
          label: '84 in bezel (tape outside)',
          kind: 'circle',
          center: [0, 0],
          size: 84 * IN,
          rotation: 0,
          tapeWidth: 1.88 * IN,
          edge: 'inner',
          key: true,
          color: BLUE_TAPE,
        },
      ],
      tags: [
        { id: 0, size: 0.15, plane: 'wall', center: [0, 42 * IN + 1.88 * IN + 0.05 + 0.075, 0], angle: 0, status: 'approx', sigma: 0.03 },
        { id: 1, size: 0.15, plane: 'wall', center: [42 * IN + 1.88 * IN + 0.05 + 0.075, 0, 0], angle: 0, status: 'approx', sigma: 0.03 },
      ],
    },
    tolerance: { green: 0.25 * IN, yellow: 0.75 * IN },
    roomSide: 'cave',
    priors: [
      { id: 'bezel', label: 'Bezel circle', kind: 'circle', expected: 84 * IN, sizeTol: 0.04, orientation: 'vertical', weight: 1, why: 'The only feature that is in the scans and in the shop. Long baseline and exact design size.' },
      { id: 'glass', label: 'Glass plane', kind: 'plane', orientation: 'vertical', weight: 0.6, why: 'Gives the wall plane and the cave-side normal.' },
      { id: 'floor', label: 'Floor plane', kind: 'plane', orientation: 'horizontal', weight: 0.5, why: 'Gives the heights. Checks the 61 in floor-to-centre height.' },
      { id: 'clock', label: 'Plumb / level reference', kind: 'line', orientation: 'vertical', weight: 0.4, why: 'A circle does not show its rotation. Gravity or a level line gives it.' },
    ],
    steps: [
      'Measure the tape width. Then measure the circle from outside to outside at 0°, 45° and 90°.',
      'Print tags 0 and 1 at 150 mm. Attach tag 0 at 12 o\'clock and tag 1 at 3 o\'clock, immediately outside the tape.',
      'Use the motion sensors. Gravity gives the rotation of the circle.',
      'Align on the circle. Then walk around it until the app measures the tags.',
      'Put floor tags where you will tape the cave footprint.',
    ],
  },
]

export function profileById(id: string) {
  return PROFILES.find((p) => p.id === id) ?? PROFILES[0]
}

export const INCH = IN
