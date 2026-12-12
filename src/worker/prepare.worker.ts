import { prepare } from '../lib/preparation'
import type { MeshSamples } from '../lib/twinfit'

self.onmessage = ({ data }: MessageEvent<{ pos: Float32Array; mesh?: MeshSamples }>) => {
  try {
    self.postMessage({ placements: prepare(data.pos, data.mesh) })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Unable to read the floor.' })
  }
}
