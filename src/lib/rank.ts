export interface Weights {
  hidden: number[][]
  output: number[]
}
export function activate(model: Weights, x: number[]) {
  return model.hidden.map((w) => Math.tanh(x.reduce((sum, v, i) => sum + v * w[i], w[x.length])))
}
export function value(model: Weights, h: number[]) {
  return h.reduce((s, a, i) => s + a * model.output[i], 0)
}
export function rank<T extends { features: number[] }>(model: Weights, walls: T[]) {
  return walls.map((w) => ({ ...w, score: value(model, activate(model, w.features)) })).sort((a, b) => b.score - a.score)
}
