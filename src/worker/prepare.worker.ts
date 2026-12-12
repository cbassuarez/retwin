import { prepare, type SourceOptions } from '../lib/preparation'
import type { MeshSamples } from '../lib/twinfit'

self.onmessage = ({ data }: MessageEvent<SourceOptions & { pos: Float32Array; mesh?: MeshSamples }>) => {
  try {
    self.postMessage({ placements: prepare(data.pos, data.mesh, data) })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Unable to read the floor.' })
  }
}
