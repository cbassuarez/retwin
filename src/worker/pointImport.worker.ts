import { decodePoints, invalidCloud } from '../lib/pointImport'

self.onmessage = async ({data}: MessageEvent<File>) => {
  try {
    const result = await decodePoints(data)
    self.postMessage({result}, {transfer:Object.values(result).map(attribute => attribute.buffer)})
  } catch (e) {
    self.postMessage({error:e instanceof Error ? e.message : invalidCloud})
  }
}
