/// <reference lib="webworker" />
import { compareCuts, type CutProbe } from '../lib/cutSensitivity'

self.onmessage = ({ data }: MessageEvent<CutProbe>) => {
  try {
    self.postMessage(compareCuts(data))
  } catch {
    self.postMessage(null)
  }
}
