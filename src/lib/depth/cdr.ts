// ROS 2 sensor_msgs/msg/Image in CDR (XCDR1, the encoding foxglove_bridge sends for ROS 2 topics).
// Depth images only: 16UC1 / mono16 (millimetres) and 32FC1 (metres). Alignment is relative to the
// end of the 4-byte encapsulation header.

export interface DepthImage {
  width: number
  height: number
  /** Metres along the optical axis; 0 or NaN where the sensor has no value. */
  z: Float32Array
  /** Sensor time of the image (ns), from the message header. */
  stampNs: number
  frameId: string
  encoding: string
}

class Reader {
  private o = 4
  private readonly le: boolean
  constructor(private readonly v: DataView) {
    if (v.byteLength < 4) throw new Error('CDR: message too short')
    // Representation identifier: 0x0000 CDR_BE, 0x0001 CDR_LE.
    this.le = v.getUint8(1) === 1
  }
  private align(n: number) { const r = (this.o - 4) % n; if (r) this.o += n - r }
  private need(n: number) { if (this.o + n > this.v.byteLength) throw new Error('CDR: message ends early') }
  u8() { this.need(1); return this.v.getUint8(this.o++) }
  u32() { this.align(4); this.need(4); const x = this.v.getUint32(this.o, this.le); this.o += 4; return x }
  i32() { this.align(4); this.need(4); const x = this.v.getInt32(this.o, this.le); this.o += 4; return x }
  string() {
    const n = this.u32()
    this.need(n)
    const bytes = new Uint8Array(this.v.buffer, this.v.byteOffset + this.o, Math.max(0, n - 1))
    this.o += n
    return new TextDecoder().decode(bytes)
  }
  bytes() {
    const n = this.u32()
    this.need(n)
    const b = new Uint8Array(this.v.buffer, this.v.byteOffset + this.o, n)
    this.o += n
    return b
  }
}

export function decodeRosImage(msg: Uint8Array): DepthImage {
  const r = new Reader(new DataView(msg.buffer, msg.byteOffset, msg.byteLength))
  const sec = r.i32()
  const nsec = r.u32()
  const frameId = r.string()
  const height = r.u32()
  const width = r.u32()
  const encoding = r.string()
  const bigEndian = r.u8() !== 0
  const step = r.u32()
  const data = r.bytes()
  const z = new Float32Array(width * height)
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const enc = encoding.toLowerCase()
  if (enc === '16uc1' || enc === 'mono16') {
    if (step < width * 2 || data.length < step * height) throw new Error('Image: data is shorter than width x height')
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) z[y * width + x] = dv.getUint16(y * step + 2 * x, !bigEndian) / 1000
  } else if (enc === '32fc1') {
    if (step < width * 4 || data.length < step * height) throw new Error('Image: data is shorter than width x height')
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) z[y * width + x] = dv.getFloat32(y * step + 4 * x, !bigEndian)
  } else {
    throw new Error(`Image: encoding ${encoding} is not a depth image (use 16UC1 or 32FC1)`)
  }
  return { width, height, z, stampNs: sec * 1e9 + nsec, frameId, encoding }
}

/** The inverse, for tests and for a bridge written in JS: little-endian CDR. */
export function encodeRosImage(img: { width: number; height: number; encoding: '16UC1' | '32FC1'; values: ArrayLike<number>; stampNs?: number; frameId?: string }): Uint8Array {
  const out: number[] = [0, 1, 0, 0]
  const pad = (n: number) => { while ((out.length - 4) % n) out.push(0) }
  const u32 = (x: number) => { pad(4); out.push(x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255) }
  const str = (s: string) => { const b = new TextEncoder().encode(s); u32(b.length + 1); out.push(...b, 0) }
  const stamp = img.stampNs ?? 0
  u32(Math.floor(stamp / 1e9))
  u32(Math.round(stamp % 1e9))
  str(img.frameId ?? 'camera')
  u32(img.height)
  u32(img.width)
  str(img.encoding)
  out.push(0)
  const bpp = img.encoding === '16UC1' ? 2 : 4
  u32(img.width * bpp)
  const data = new Uint8Array(img.width * img.height * bpp)
  const dv = new DataView(data.buffer)
  for (let i = 0; i < img.width * img.height; i++) {
    if (bpp === 2) dv.setUint16(2 * i, Math.round(img.values[i]), true)
    else dv.setFloat32(4 * i, img.values[i], true)
  }
  u32(data.length)
  return Uint8Array.from([...out, ...data])
}
