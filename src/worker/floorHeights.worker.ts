/// <reference lib="webworker" />
import { floorHeights, type FloorRequest } from '../lib/floorHeights'

self.onmessage = ({ data }: MessageEvent<FloorRequest>) => {
  try { self.postMessage(floorHeights(data)) }
  catch { self.postMessage(null) }
}
