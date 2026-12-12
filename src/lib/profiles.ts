// Profiles: what we are modelling. Each profile carries the key scene (shapes + seed tags),
// the tolerance budget for the tape-line heatmap, and the feature priors the scorer uses.
import type { KeyScene, TapeShape } from './scene'
import { measure, regionalUnits, type Units } from './units'

const IN = 0.0254
const TAG_SIZE = 0.15
const TAG_GAP = 0.05
const BEZEL_DIAMETER = 84 * IN
const BEZEL_HEIGHT = 61 * IN
const WALL_SIDE = 36 * IN

// Keep the guide and the generated check lines on the same metre dimensions.
export const tutorialDimensions = {
  side: 12 * IN, height: 1.2, levelEnd: 36 * IN, floorEnd: 96 * IN,
} as const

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
  /** Physical target for green (m). The field view reserves a margin. */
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
    label: 'Taped square',
    kind: 'square',
    center: [0, 0],
    size: tutorialDimensions.side,
    rotation: 0,
    tapeWidth: 1.88 * IN,
    edge: 'outer',
    key: true,
    color: BLUE_TAPE,
  }
}

function buildProfiles(units: Units): Profile[] {
  const length = (metres: number) => measure(metres, units)
  const { side, height, levelEnd, floorEnd } = tutorialDimensions
  const tutorial: Profile = {
    id: 'tutorial',
    name: 'Tutorial · Taped square',
    blurb: `Practise with a ${length(side)} taped square and one printed tag. Check the lines with a tape measure.`,
    scene: {
      floorToCenter: height,
      shapes: [tutorialSquare()],
      tags: [{ id: 0, size: TAG_SIZE, plane: 'wall', center: [0, side / 2 + TAG_GAP + TAG_SIZE / 2, 0], angle: 0, status: 'approx', sigma: 0.03 }],
    },
    tolerance: { green: 0.25 * IN, yellow: 0.75 * IN },
    roomSide: 'n/a',
    priors: [
      { id: 'square', label: 'Taped square', kind: 'corner', expected: side, sizeTol: 0.03, orientation: 'vertical', weight: 1, why: 'Four long straight edges give the position, scale and rotation.' },
    ],
    steps: [
      `Tape a square on the wall. Each side measures ${length(side)} from outer edge to outer edge. Put the centre ${length(height)} above the floor.`,
      `Print tag 0 at ${length(TAG_SIZE)}. Check the bar with a ruler.`,
      `Attach tag 0 upright. Leave ${length(TAG_GAP)} between the tape and the tag.`,
      'Point the phone at the square. Hold it still until the status shows Aligned.',
      'Move from side to side until the app measures the tag. Then check a line with a tape measure.',
      `The level line runs from ${length(side)} to ${length(levelEnd)} right of centre. The parallel floor line is ${length(side)} from the wall. The other extends ${length(floorEnd)} into the room.`,
    ],
  }
  const bezel: Profile = {
    id: 'mba-bezel',
    name: 'MBA Tiny Drifters · Bezel',
    blurb: `Align the cave-side mockup to the ${length(BEZEL_DIAMETER)} bezel. Place the tape outside the circle.`,
    scene: {
      floorToCenter: BEZEL_HEIGHT,
      shapes: [
        {
          id: 'bezel',
          label: 'Bezel (tape outside)',
          kind: 'circle',
          center: [0, 0],
          size: BEZEL_DIAMETER,
          rotation: 0,
          tapeWidth: 1.88 * IN,
          edge: 'inner',
          key: true,
          color: BLUE_TAPE,
        },
      ],
      tags: [
        { id: 0, size: TAG_SIZE, plane: 'wall', center: [0, BEZEL_DIAMETER / 2 + 1.88 * IN + TAG_GAP + TAG_SIZE / 2, 0], angle: 0, status: 'approx', sigma: 0.03 },
        { id: 1, size: TAG_SIZE, plane: 'wall', center: [BEZEL_DIAMETER / 2 + 1.88 * IN + TAG_GAP + TAG_SIZE / 2, 0, 0], angle: 0, status: 'approx', sigma: 0.03 },
      ],
    },
    tolerance: { green: 0.25 * IN, yellow: 0.75 * IN },
    roomSide: 'cave',
    priors: [
      { id: 'bezel', label: 'Bezel circle', kind: 'circle', expected: BEZEL_DIAMETER, sizeTol: 0.04, orientation: 'vertical', weight: 1, why: 'The only feature that is in the scans and in the shop. Long baseline and exact design size.' },
      { id: 'glass', label: 'Glass plane', kind: 'plane', orientation: 'vertical', weight: 0.6, why: 'Gives the wall plane and the cave-side normal.' },
      { id: 'floor', label: 'Floor plane', kind: 'plane', orientation: 'horizontal', weight: 0.5, why: `Checks the ${length(BEZEL_HEIGHT)} floor-to-centre height.` },
      { id: 'clock', label: 'Plumb / level reference', kind: 'line', orientation: 'vertical', weight: 0.4, why: 'A circle does not show its rotation. Gravity or a level line gives it.' },
    ],
    steps: [
      'Measure the tape width. Then measure the circle from outside to outside at 0°, 45° and 90°.',
      `Print tags 0 and 1 at ${length(TAG_SIZE)}. Place tag 0 above the circle and tag 1 to its right, each ${length(TAG_GAP)} beyond the tape.`,
      'Use the motion sensors. Gravity gives the rotation of the circle.',
      'Align on the circle. Then walk around it until the app measures the tags.',
      'Put floor tags where you will tape the cave footprint.',
    ],
  }
  const rim: Profile = {
    id: 'rim', name: 'Circular rim', roomSide: 'n/a',
    blurb: 'Align a circular feature in the scan with a rim or a taped circle in the room.',
    tolerance: { ...bezel.tolerance },
    scene: { ...bezel.scene, shapes: [{ ...bezel.scene.shapes[0], label: 'Circular rim' }] },
    priors: [{ ...bezel.priors[0], label: 'Rim', why: 'The scan and the room share this diameter.' }],
    steps: [
      'Measure the rim diameter and the height of its centre. Enter both in Advanced settings.',
      `Print the start tags. Put tag 0 above the rim and tag 1 to its right. Leave ${length(TAG_GAP)} clear.`,
      'Check the fitted rim, floor and room side. Open Twin to correct the alignment.',
      'Start the camera. Walk slowly around the key. Pause at each step.',
      'Check the tape lines against independent marks.',
    ],
  }
  const wall: Profile = {
    id: 'wall', name: 'Straight wall', roomSide: 'n/a',
    blurb: 'Use the bottom edge of a straight wall. Its midpoint goes below the centre of the square.',
    tolerance: { ...bezel.tolerance },
    scene: {
      floorToCenter: 48 * IN,
      shapes: [{ ...tutorialSquare(), size: WALL_SIDE, label: 'Wall square' }],
      tags: [
        { id: 0, size: TAG_SIZE, plane: 'wall', center: [0, WALL_SIDE / 2 + (TAG_GAP + TAG_SIZE / 2), 0], angle: 0, status: 'approx', sigma: 0.03 },
        { id: 1, size: TAG_SIZE, plane: 'wall', center: [WALL_SIDE / 2 + (TAG_GAP + TAG_SIZE / 2), 0, 0], angle: 0, status: 'approx', sigma: 0.03 },
      ],
    },
    priors: [],
    steps: [
      `Tape a level square on the new wall. The default side is ${length(WALL_SIDE)} from outer edge to outer edge.`,
      'Measure the side and the height of the centre. Enter both in Advanced settings.',
      `Print the start tags. Put tag 0 above the square and tag 1 on the right. Leave ${length(TAG_GAP)} clear.`,
      'Check the proposed wall in Plan. For manual alignment, open Twin and pick two points on the wall base, left first.',
      'Check the span. Its midpoint goes directly below the centre of the square. Check that the room extends towards you.',
      'Select Field. Pause at six or more points around the key. Then check the tape lines.',
    ],
  }
  return [tutorial, bezel, rim, wall]
}

// Profiles are shared across renders. Localizing the guide never changes a saved scene.
const byUnits = { in: buildProfiles('in'), mm: buildProfiles('mm') }

export function profilesFor(units: Units) {
  return byUnits[units]
}

export const PROFILES = profilesFor(regionalUnits())

export function profileById(id: string, units = regionalUnits()) {
  const profiles = profilesFor(units)
  return profiles.find((p) => p.id === id) ?? profiles[0]
}

export const INCH = IN
