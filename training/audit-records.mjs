// An offline check of preassigned partitions. Print counts only, never codes or raw examples.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k))
const group = code => typeof code === 'string' && /^[a-f0-9]{8}$/.test(code)
const validPoint = p => exact(p, ['floor', 'predictedMm', 'displayedMm', 'limitMm', 'missMm']) &&
  typeof p.floor === 'boolean' && [p.predictedMm, p.displayedMm, p.limitMm, p.missMm].every(Number.isFinite) &&
  p.predictedMm > 0 && p.displayedMm >= p.predictedMm && p.limitMm > 0 && p.missMm >= 0

function valid(r) {
  if (!exact(r, ['definition','purpose','groups','setup','calibrated','outcome','evidence','locations']) ||
      r.definition !== 'retwin:training:1' || r.purpose !== 'field-error-training-and-evaluation' ||
      !exact(r.groups, ['site','cameraFamily']) || !group(r.groups.site) || !group(r.groups.cameraFamily) ||
      !['key','floor-camera','floor-measured'].includes(r.setup) || typeof r.calibrated !== 'boolean' ||
      !Array.isArray(r.locations)) return false
  if (r.outcome === 'measured') return ['survey','independent-mark'].includes(r.evidence) &&
    r.locations.length > 0 && r.locations.every(list => Array.isArray(list) && list.length > 0 && list.every(validPoint))
  return ['failed','abstained'].includes(r.outcome) && r.evidence === 'operator-report' && !r.locations.length
}

function audit(paths) {
  if (paths.length < 2 || paths.length > 3) throw Error('Use node training/audit-records.mjs TRAIN TEST [VALIDATION]')
  const indices = { site: new Map(), cameraFamily: new Map() }
  const totals = {}
  for (const [i, path] of paths.entries()) {
    const split = ['train','test','validation'][i]
    const summary = { measured: 0, abstained: 0, failed: 0, locations: 0, checks: 0 }
    let files
    try { files = readdirSync(path, { withFileTypes: true }).filter(f => !f.name.startsWith('.')) }
    catch { throw Error('Cannot read the ' + split + ' directory.') }
    if (!files.length) throw Error('Empty ' + split + ' partition.')
    for (const [j, file] of files.entries()) {
      const ref = split + ' file ' + (j + 1)
      if (!file.isFile() || !file.name.endsWith('.json')) throw Error('Expected a training JSON in ' + ref)
      let r
      try { r = JSON.parse(readFileSync(join(path, file.name), 'utf8')) }
      catch { throw Error('Unreadable JSON in ' + ref) }
      if (!valid(r)) throw Error('Unexpected fields or invalid evidence in ' + ref)
      for (const [k, index] of Object.entries(indices)) {
        const previous = index.get(r.groups[k])
        if (previous && previous !== split) throw Error(k + ' leakage between ' + previous + ' and ' + ref)
        index.set(r.groups[k], split)
      }
      summary[r.outcome]++
      summary.locations += r.locations.length
      for (const observations of r.locations) summary.checks += observations.length
    }
    totals[split] = summary
  }
  return totals
}

try {
  console.log(JSON.stringify(audit(process.argv.slice(2)), null, 2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
