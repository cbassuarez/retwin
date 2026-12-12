import type { MeshSamples, PlaneCandidate } from './twinfit'
import { describeSurface } from './surface'
import { rank } from './rank'
import model from './surface-model.json'

/** Suggest an order for the expensive circumference search. Scores are relative,
 * not probabilities. A surface recommendation alone cannot place a scan. */
export function rimSearch(mesh: MeshSamples, planes: PlaneCandidate[], diameter: number) {
  const options = planes
    .filter((p) => p.orientation === 'vertical' && p.area > 0)
    .map((plane) => ({ plane, features: describeSurface(mesh, plane, diameter / 2) }))
  return rank(model, options).map((o) => o.plane)
}
