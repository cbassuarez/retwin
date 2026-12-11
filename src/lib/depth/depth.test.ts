// The depth connector without a sensor: CDR images round-trip, the sampler scales and rejects
// edges, and the Foxglove client subscribes to the right topic and decodes its frames.
import { describe, expect, it } from 'vitest'
import { decodeRosImage, encodeRosImage } from './cdr'
import { FoxgloveDepth, pickDepthTopic } from './foxglove'
import { DEPTH_NOISE, depthSampler } from './sampler'

describe('CDR depth image', () => {
  it('decodes 16UC1 millimetres and 32FC1 metres', () => {
    const w = 5, h = 3
    const mm = Array.from({ length: w * h }, (_, i) => 1000 + 10 * i)
    const a = decodeRosImage(encodeRosImage({ width: w, height: h, encoding: '16UC1', values: mm, stampNs: 12_500_000_000, frameId: 'camera_color_optical_frame' }))
    expect([a.width, a.height, a.encoding, a.frameId]).toEqual([5, 3, '16UC1', 'camera_color_optical_frame'])
    expect(a.stampNs).toBe(12_500_000_000)
    expect(a.z[7]).toBeCloseTo(1.07, 6)
    const m = decodeRosImage(encodeRosImage({ width: w, height: h, encoding: '32FC1', values: mm.map((x) => x / 1000) }))
    expect(m.z[14]).toBeCloseTo(1.14, 6)
  })
  it('refuses colour images and short data', () => {
    const bad = encodeRosImage({ width: 2, height: 2, encoding: '16UC1', values: [1, 2, 3, 4] })
    const txt = new TextDecoder().decode(bad).replace('16UC1', 'rgb8!')
    expect(() => decodeRosImage(new TextEncoder().encode(txt))).toThrow()
    expect(() => decodeRosImage(bad.slice(0, bad.length - 3))).toThrow()
  })
})

describe('depth sampler', () => {
  const W = 64, H = 48
  // A wall at 2 m with a box at 1 m on the right half.
  const values = Array.from({ length: W * H }, (_, i) => ((i % W) >= 32 ? 1000 : 2000))
  const img = decodeRosImage(encodeRosImage({ width: W, height: H, encoding: '16UC1', values }))
  const s = depthSampler(img, 640, 480, DEPTH_NOISE.stereo)
  it('maps frame pixels to depth pixels', () => {
    expect(s([100, 240])!.z).toBeCloseTo(2, 6)
    expect(s([500, 240])!.z).toBeCloseTo(1, 6)
    expect(s([100, 240])!.sigma).toBeCloseTo(DEPTH_NOISE.stereo.a + 2 * DEPTH_NOISE.stereo.b, 6)
  })
  it('gives nothing on a depth edge, at the border, or where the sensor has no value', () => {
    expect(s([315, 240])).toBeNull()
    expect(s([2, 240])).toBeNull()
    const holes = decodeRosImage(encodeRosImage({ width: W, height: H, encoding: '16UC1', values: values.map(() => 0) }))
    expect(depthSampler(holes, 640, 480, DEPTH_NOISE.tof)([100, 240])).toBeNull()
  })
})

describe('Foxglove WebSocket client', () => {
  it('picks the registered depth topic', () => {
    expect(pickDepthTopic([{ channelId: 1, topic: '/camera/color/image_raw' }, { channelId: 2, topic: '/camera/depth/image_rect_raw' }, { channelId: 3, topic: '/camera/aligned_depth_to_color/image_raw' }])!.channelId).toBe(3)
  })

  it('subscribes, decodes frames for its subscription only, and reports errors', () => {
    const sent: string[] = []
    let sock: FakeWS | null = null
    class FakeWS {
      binaryType = 'blob'
      readyState = 1
      onopen: ((e: Event) => void) | null = null
      onclose: ((e: CloseEvent) => void) | null = null
      onerror: ((e: Event) => void) | null = null
      onmessage: ((e: MessageEvent) => void) | null = null
      constructor(public url: string, public protocol: string) { sock = this }
      send(s: string) { sent.push(s) }
      close() { this.onclose?.({} as CloseEvent) }
    }
    const link = new FoxgloveDepth(FakeWS as never)
    const got: number[] = []
    link.onImage((img) => got.push(img.z[0]))
    link.connect('ws://localhost:8765')
    expect(sock!.protocol).toBe('foxglove.websocket.v1')
    sock!.onopen!({} as Event)
    sock!.onmessage!({ data: JSON.stringify({ op: 'advertise', channels: [
      { id: 4, topic: '/camera/color/image_raw', encoding: 'cdr', schemaName: 'sensor_msgs/msg/Image' },
      { id: 9, topic: '/camera/aligned_depth_to_color/image_raw', encoding: 'cdr', schemaName: 'sensor_msgs/msg/Image' },
      { id: 11, topic: '/scan', encoding: 'cdr', schemaName: 'sensor_msgs/msg/LaserScan' },
    ] }) } as MessageEvent)
    const sub = JSON.parse(sent[0])
    expect(sub).toEqual({ op: 'subscribe', subscriptions: [{ id: 1, channelId: 9 }] })
    expect(link.state.topics.map((t) => t.channelId)).toEqual([4, 9])
    const frame = (subId: number, mm: number) => {
      const payload = encodeRosImage({ width: 2, height: 2, encoding: '16UC1', values: [mm, mm, mm, mm] })
      const buf = new ArrayBuffer(13 + payload.length)
      const v = new DataView(buf)
      v.setUint8(0, 1); v.setUint32(1, subId, true); v.setBigUint64(5, 0n, true)
      new Uint8Array(buf, 13).set(payload)
      return buf
    }
    sock!.onmessage!({ data: frame(1, 1500) } as MessageEvent)
    sock!.onmessage!({ data: frame(7, 900) } as MessageEvent)
    expect(got).toEqual([1.5])
    link.choose('/camera/color/image_raw')
    expect(JSON.parse(sent[1])).toEqual({ op: 'unsubscribe', subscriptionIds: [1] })
    expect(JSON.parse(sent[2])).toEqual({ op: 'subscribe', subscriptions: [{ id: 2, channelId: 4 }] })
    sock!.onerror!({} as Event)
    expect(link.state.status).toBe('error')
  })
})
