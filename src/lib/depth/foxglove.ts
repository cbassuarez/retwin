// Depth from a Foxglove WebSocket server (protocol foxglove.websocket.v1). foxglove_bridge serves any
// ROS 2 topic this way, and every common depth camera and LiDAR has a ROS 2 driver: realsense-ros,
// OrbbecSDK_ROS2, Azure Kinect ROS driver, livox_ros_driver2, ouster-ros. The browser cannot open
// USB sensors itself; the bridge runs on the same computer or network.
//
// Only depth images registered to the camera retwin uses (sensor_msgs/msg/Image, CDR, 16UC1 or
// 32FC1) are taken. A point cloud from a LiDAR with its own frame needs extrinsics first.
import { decodeRosImage, type DepthImage } from './cdr'

export interface DepthTopic { channelId: number; topic: string }
export interface DepthLinkState {
  status: 'off' | 'connecting' | 'open' | 'error'
  message: string
  url: string
  topics: DepthTopic[]
  topic: string | null
  /** Depth images per second over the last 2 s. */
  fps: number
}

type WSLike = Pick<WebSocket, 'send' | 'close' | 'readyState'> & {
  binaryType: string
  onopen: ((e: Event) => void) | null
  onclose: ((e: CloseEvent) => void) | null
  onerror: ((e: Event) => void) | null
  onmessage: ((e: MessageEvent) => void) | null
}
type WSCtor = new (url: string, protocols?: string | string[]) => WSLike

const IMAGE = 'sensor_msgs/msg/Image'

/** Prefer depth registered to colour, then any depth topic. */
export function pickDepthTopic(topics: DepthTopic[]): DepthTopic | null {
  const score = (t: string) => (/aligned_depth_to_color|depth_registered|depth_to_rgb/i.test(t) ? 2 : /depth/i.test(t) ? 1 : 0)
  return [...topics].sort((a, b) => score(b.topic) - score(a.topic))[0] ?? null
}

export class FoxgloveDepth {
  private ws: WSLike | null = null
  private channels = new Map<number, DepthTopic>()
  private subId = 0
  private subChannel = -1
  private wantTopic: string | null = null
  private times: number[] = []
  private imageFns = new Set<(img: DepthImage) => void>()
  private stateFns = new Set<(s: DepthLinkState) => void>()
  state: DepthLinkState = { status: 'off', message: '', url: '', topics: [], topic: null, fps: 0 }

  constructor(private readonly WS: WSCtor = WebSocket as unknown as WSCtor) {}

  onImage(fn: (img: DepthImage) => void) { this.imageFns.add(fn); return () => { this.imageFns.delete(fn) } }
  onState(fn: (s: DepthLinkState) => void) { this.stateFns.add(fn); fn(this.state); return () => { this.stateFns.delete(fn) } }

  private set(p: Partial<DepthLinkState>) {
    this.state = { ...this.state, ...p }
    for (const f of this.stateFns) f(this.state)
  }

  connect(url: string, topic: string | null = null) {
    this.close()
    this.wantTopic = topic
    this.set({ status: 'connecting', message: '', url, topics: [], topic: null, fps: 0 })
    let ws: WSLike
    try {
      ws = new this.WS(url, 'foxglove.websocket.v1')
    } catch (e) {
      this.set({ status: 'error', message: String((e as Error).message ?? e) })
      return
    }
    ws.binaryType = 'arraybuffer'
    this.ws = ws
    ws.onopen = () => { if (this.ws === ws) this.set({ status: 'open', message: 'Connected. Waiting for a depth topic.' }) }
    ws.onerror = () => { if (this.ws === ws) this.set({ status: 'error', message: `No connection to ${url}. Make sure the bridge runs and the address is correct.` }) }
    ws.onclose = () => { if (this.ws === ws) { this.ws = null; if (this.state.status !== 'error') this.set({ status: 'off', message: 'Disconnected.', fps: 0 }) } }
    ws.onmessage = (e) => { if (this.ws === ws) this.message(e.data) }
  }

  close() {
    const ws = this.ws
    this.ws = null
    this.channels.clear()
    this.subChannel = -1
    this.times = []
    if (ws) { try { ws.close() } catch { /* already closed */ } }
    if (this.state.status !== 'off') this.set({ status: 'off', message: '', topics: [], topic: null, fps: 0 })
  }

  choose(topic: string) {
    this.wantTopic = topic
    const ch = [...this.channels.values()].find((c) => c.topic === topic)
    if (ch) this.subscribe(ch)
  }

  private subscribe(ch: DepthTopic) {
    if (!this.ws || ch.channelId === this.subChannel) return
    if (this.subChannel >= 0) this.ws.send(JSON.stringify({ op: 'unsubscribe', subscriptionIds: [this.subId] }))
    this.subId++
    this.subChannel = ch.channelId
    this.ws.send(JSON.stringify({ op: 'subscribe', subscriptions: [{ id: this.subId, channelId: ch.channelId }] }))
    this.set({ topic: ch.topic, message: `Receiving ${ch.topic}.` })
  }

  private message(data: unknown) {
    if (typeof data === 'string') {
      let m: { op?: string; channels?: { id: number; topic: string; encoding: string; schemaName: string }[]; channelIds?: number[]; message?: string }
      try { m = JSON.parse(data) } catch { return }
      if (m.op === 'advertise' && m.channels) {
        for (const c of m.channels) if (c.schemaName === IMAGE && c.encoding === 'cdr') this.channels.set(c.id, { channelId: c.id, topic: c.topic })
        this.topicsChanged()
      } else if (m.op === 'unadvertise' && m.channelIds) {
        for (const id of m.channelIds) { this.channels.delete(id); if (id === this.subChannel) this.subChannel = -1 }
        this.topicsChanged()
      } else if (m.op === 'status' && m.message) {
        this.set({ message: m.message })
      }
      return
    }
    if (!(data instanceof ArrayBuffer) || data.byteLength < 13) return
    const v = new DataView(data)
    if (v.getUint8(0) !== 1 || v.getUint32(1, true) !== this.subId) return
    let img: DepthImage
    try {
      img = decodeRosImage(new Uint8Array(data, 13))
    } catch (e) {
      this.set({ message: String((e as Error).message ?? e) })
      return
    }
    const now = performance.now()
    this.times.push(now)
    while (this.times.length && now - this.times[0] > 2000) this.times.shift()
    const fps = this.times.length / 2
    if (Math.abs(fps - this.state.fps) >= 0.5) this.set({ fps })
    for (const f of this.imageFns) f(img)
  }

  private topicsChanged() {
    const topics = [...this.channels.values()]
    this.set({ topics })
    const want = topics.find((t) => t.topic === this.wantTopic) ?? (this.subChannel < 0 ? pickDepthTopic(topics) : null)
    if (want) this.subscribe(want)
    else if (!topics.length) this.set({ message: 'Connected. The bridge has no depth image topic (sensor_msgs/msg/Image).' })
  }
}

/** The one link the app uses (Free mode). */
export const depthLink = new FoxgloveDepth()
