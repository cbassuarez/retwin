import { expect, it } from 'vitest'
import { calibrationUpdate, type IntrinsicsEstimate } from './intrinsics'

it('uses a tighter optical centre during a settled joint camera correction', () => {
  const current = { focalSigma: .01, principalSigma: .002 }
  const estimate: IntrinsicsEstimate = {
    scale: 1.0001, sigma: .002, converged: true,
    dx: .5, dy: .5, sigmaP: .75, principalConverged: true,
    dk1: 0, sigmaK1: .01, views: 12, L: 1000,
  }
  const update = calibrationUpdate(estimate, current)!
  expect(update.focalDone).toBe(true)
  expect(update.principalSigma).toBeCloseTo(Math.hypot(.75, 1, 1)/1000, 8)
  // No isolated camera restart for a small gain. Require settled geometry
  // and retain the previous bound when including the step would worsen it.
  expect(calibrationUpdate(estimate, {...current, focalSigma:.002})).toBeNull()
  expect(calibrationUpdate({...estimate, principalConverged:false}, current)?.dx).toBeUndefined()
  expect(calibrationUpdate({...estimate, dx:.9}, current)?.dx).toBeUndefined()
})
