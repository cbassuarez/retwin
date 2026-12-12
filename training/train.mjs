// Use Vite's TypeScript loader so training and inference share feature extraction.
import { createServer } from 'vite'
import { writeFileSync } from 'node:fs'
const vite = await createServer({
  configFile: false,
  server: { ws: false, middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const load = (path) => vite.ssrLoadModule('/' + path + '.ts')
const { wallCandidates, wallInputs } = await load('src/lib/walls')
const { activate, value, rank } = await load('src/lib/rank')
const { rng, v3 } = await load('src/lib/linalg')
const { room } = await load('training/rooms')
const { surfaceInputs } = await load('src/lib/surface')
const { surfaces } = await load('training/surfaces')
await vite.close()
for (const kind of ['wall', 'surface']) {
  const file = 'src/lib/' + kind + '-model.json'
  const inputs = kind === 'wall' ? wallInputs : surfaceInputs
  const g = rng(61124)
  const init = () => g.range(-0.45, 0.45)
  const model = {
    hidden: Array.from({ length: 8 }, () => Array.from({ length: inputs.length + 1 }, init)),
    output: Array.from({ length: 8 }, init),
  }
  function examples(first, count, stress = false) {
    return Array.from({ length: count }, (_, i) => {
      if (kind === 'surface') return { walls: surfaces(first + i, stress), match: (w) => !!w?.target }
      const { pos, start, end } = room(first + i, stress)
      const { walls } = wallCandidates(pos)
      // Ground truth comes from the generator, never from the input scores.
      const match = (w) => !!w && v3.norm(v3.sub(w.start, start)) < 0.025 && v3.norm(v3.sub(w.end, end)) < 0.025
      return { walls, match }
    })
  }
  const train = examples(1, 1600),
    dev = examples(10001, 300)
  const pairs = train.flatMap(({ walls, match }) => {
    const yes = walls.find(match)
    return yes ? walls.filter((w) => !match(w)).map((no) => [yes.features, no.features]) : []
  })
  function report(set, m) {
    const count = (fn) => set.filter(fn).length
    // Equally weight relative length, one-sidedness, corner support and height persistence.
    const rule = ({ features: f }) => (kind === 'surface' ? f[0] + f[6] + f[7] : f[1] + f[2] + f[3] + (f[4] + f[5] + f[6]) / 3)
    return {
      geometry: count((r) => r.match([...r.walls].sort((a, b) => rule(b) - rule(a))[0])),
      rooms: set.length,
      candidate: count((r) => r.walls.some(r.match)),
      [kind === 'wall' ? 'longest' : 'largest']: count((r) => r.match(r.walls[0])),
      first: count((r) => r.match(rank(m, r.walls)[0])),
      top3: count((r) => rank(m, r.walls).slice(0, 3).some(r.match)),
    }
  }
  let best,
    epoch,
    hits = -1
  for (let step = 1; step <= 24; step++) {
    for (let i = pairs.length - 1; i > 0; i--) {
      const j = Math.floor(g.next() * (i + 1))
      ;[pairs[i], pairs[j]] = [pairs[j], pairs[i]]
    }
    const lr = 0.022 / Math.sqrt(step)
    for (const [x, y] of pairs) {
      // SGD on log(1 + exp(score(negative) - score(positive))).
      const a = activate(model, x),
        b = activate(model, y)
      const delta = lr / (1 + Math.exp(value(model, a) - value(model, b)))
      for (let j = 0; j < a.length; j++) {
        const w = model.hidden[j],
          d = delta * model.output[j]
        for (let k = 0; k < w.length; k++) w[k] += d * ((1 - a[j] ** 2) * (x[k] ?? 1) - (1 - b[j] ** 2) * (y[k] ?? 1))
        model.output[j] += delta * (a[j] - b[j])
      }
    }
    const n = report(dev, model).first
    if (n > hits) {
      hits = n
      best = structuredClone(model)
      epoch = step
    }
  }
  const test = report(examples(20001, 500), best),
    stress = report(examples(30001, 500, true), best)
  const metrics = { synthetic: true, train: train.length, pairs: pairs.length, epoch, validation: report(dev, best), test, stress }
  console.log(kind, metrics)
  if ([test, stress].some((r) => r.first <= r.geometry || r.first <= (r.largest ?? r.longest)))
    throw Error('Ranker did not beat geometric baselines')
  const output = { inputs, ...best, metrics }
  const json = JSON.stringify(output, null, 2) + '\n'
  if (process.argv.includes('--verify')) {
    const { readFileSync } = await import('node:fs')
    const stored = JSON.parse(readFileSync(file, 'utf8'))
    if (
      JSON.stringify(stored.metrics) !== JSON.stringify(metrics) ||
      [...stored.hidden.flat(), ...stored.output].some((v, i) => Math.abs(v - [...best.hidden.flat(), ...best.output][i]) > 1e-8)
    )
      throw Error('Retraining differs from the checked-in weights or metrics')
  } else writeFileSync(file, json)
}
