// Decode vertices in source order. No fitting, decimation, coordinate-frame
// assumptions or invented faces. These buffers are display data only.
export type PointBuffers = {
  position: Float32Array
  color?: Float32Array
  splatScale?: Float32Array
  splatRotation?: Float32Array
  splatOpacity?: Float32Array
}
export const invalidCloud = 'The point scan is incomplete or contains invalid values. Export it again.'
const unsupported = 'Use a point-only PLY with XYZ positions or a SPLAT file with 32 bytes per point. For a mesh, export a GLB or OBJ.'
const tooLarge = 'This point scan is too large to display. Export a smaller area.'
const budget = 256 * 1024 * 1024

function check(ok: unknown, message = invalidCloud): asserts ok {
  if (!ok) throw Error(message)
}

function allocate(count: number, rgb: boolean, gaussian: boolean): PointBuffers {
  check(Number.isSafeInteger(count) && count > 0)
  check(count * (gaussian ? 56 : rgb ? 24 : 12) <= budget, tooLarge)
  const out: PointBuffers = { position: new Float32Array(3 * count) }
  if (rgb) out.color = new Float32Array(3 * count)
  if (gaussian) {
    out.splatScale = new Float32Array(3 * count)
    out.splatRotation = new Float32Array(4 * count)
    out.splatOpacity = new Float32Array(count)
  }
  return out
}

// Three.js vertex colors are linear. The common SPLAT record and PLY RGB
// bytes represent display values. Decode once, outside the frame loop.
const linear = (x: number) => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4
const byteToLinear = Float32Array.from({ length: 256 }, (_, i) => linear(i / 255))
function xyz(out: PointBuffers, i: number, x: number, y: number, z: number) {
  const p = out.position
  p[i] = x; p[i+1] = y; p[i+2] = z
  check(Number.isFinite(p[i] + p[i+1] + p[i+2]))
}
function shape(out: PointBuffers, i: number, sx: number, sy: number, sz: number,
               w: number, x: number, y: number, z: number, alpha: number) {
  const s = out.splatScale!, q = out.splatRotation!, n = Math.hypot(w, x, y, z)
  const j = i * 3, k = i * 4
  s[j] = sx; s[j+1] = sy; s[j+2] = sz
  check(s[j] > 0 && s[j+1] > 0 && s[j+2] > 0 && n > 0 && Number.isFinite(s[j]+s[j+1]+s[j+2]+n+alpha))
  // The on-disk quaternion is WXYZ. Three uses XYZW.
  q[k] = x/n; q[k+1] = y/n; q[k+2] = z/n; q[k+3] = w/n
  out.splatOpacity![i] = alpha
}

function splat(view: DataView) {
  // 12 B position, 12 B scale, 4 B RGBA and 4 B biased quaternion.
  const count = view.byteLength / 32
  const out = allocate(count, true, true)
  const b = new Uint8Array(view.buffer)
  for (let i=0, j=0; i<count; i++, j+=32) {
    xyz(out, 3*i, view.getFloat32(j,true), view.getFloat32(j+4,true), view.getFloat32(j+8,true))
    for (let c=0; c<3; c++) out.color![3*i+c] = byteToLinear[b[j+24+c]]
    shape(out,i,view.getFloat32(j+12,true),view.getFloat32(j+16,true),view.getFloat32(j+20,true),
      b[j+28]-128,b[j+29]-128,b[j+30]-128,b[j+31]-128,b[j+27]/255)
  }
  return out
}

type Read = (offset: number, little: boolean) => number
type Column = { offset: number; read: Read; bytes: number; float: boolean }
function column(type: string, offset: number, v: DataView): Column {
  const field = (bytes: number, read: Read, float = false) => ({ offset, read:read.bind(v), bytes, float })
  switch (type) {
    case 'uchar': case 'uint8': return field(1,v.getUint8)
    case 'char': case 'int8': return field(1,v.getInt8)
    case 'ushort': case 'uint16': return field(2,v.getUint16)
    case 'short': case 'int16': return field(2,v.getInt16)
    case 'uint': case 'uint32': return field(4,v.getUint32)
    case 'int': case 'int32': return field(4,v.getInt32)
    case 'float': case 'float32': return field(4,v.getFloat32,true)
    case 'double': case 'float64': return field(8,v.getFloat64,true)
    default: throw Error(unsupported)
  }
}

function ply(v: DataView) {
  // One decoded byte must correspond to exactly one file byte in the header.
  const bytes = new Uint8Array(v.buffer)
  const header = new TextDecoder('latin1').decode(bytes.subarray(0,65536))
  const end = /^end_header[ \t]*\r?\n/m.exec(header)
  check(end && /^ply\r?\n/.test(header),unsupported)
  const start = end.index + end[0].length
  const columns = new Map<string,Column>()
  let format = '', count = 0, stride = 0, element = ''
  for (const line of header.slice(0,end.index).split(/\r?\n/)) {
    const [op, type, name] = line.trim().split(/\s+/)
    if (op === 'format') format = type
    if (op === 'element') {
      element = type
      check(/^\d+$/.test(name))
      if (type === 'vertex') {
        check(!count && !columns.size)
        count = Number(name)
      } else {
        // A trailing camera record is common on PCL exports. Only the
        // vertex block may come first. Never silently drop mesh faces.
        check(!Number(name) || (count > 0 && type !== 'face' && type !== 'tristrips'), unsupported)
      }
    }
    if (op === 'property' && element === 'vertex') {
      check(name && !columns.has(name) && columns.size < 256)
      const field = column(type,stride,v)
      columns.set(name,field)
      stride += field.bytes
    }
  }
  const ascii = format === 'ascii', little = format === 'binary_little_endian'
  check(ascii || little || format === 'binary_big_endian',unsupported)
  check(['x','y','z'].every(key=>columns.has(key)),unsupported)
  check(count * (ascii ? 2*columns.size : stride) <= bytes.length - start + Number(ascii))

  // Read just the coordinates and supported appearance fields. In particular,
  // avoid expanding millions of ignored SH coefficients into JS numbers.
  const names = [...columns.keys()]
  const sample = (key: string) => {
    const col = columns.get(key)
    check(col,unsupported)
    const index = names.indexOf(key)
    return () => ascii ? Number(parts[index]) : col.read(cursor+col.offset,little)
  }
  const fields = (keys: string[]) => keys.map(sample)
  const [x,y,z] = fields(['x','y','z'])
  const gaussian = names.some(key => /^(rot|scale)_\d+$/.test(key))
  const dc = names.some(key => key.startsWith('f_dc_'))
  const channels = dc ? ['f_dc_0','f_dc_1','f_dc_2'] :
    [['red','green','blue'],['r','g','b'],['diffuse_red','diffuse_green','diffuse_blue']].find(keys => keys.every(k=>columns.has(k)))
  check(!gaussian || channels,unsupported)
  check(channels || !['red','green','blue','diffuse_red','diffuse_green','diffuse_blue'].some(k=>columns.has(k)), unsupported)
  const rgb = channels?.map(k => {
    const col = columns.get(k)!, value = sample(k)
    const max = col.float ? 1 : 2**(col.bytes*8)-1
    return () => {
      const a = value()
      check(Number.isFinite(a))
      if (dc) return linear(Math.min(1, Math.max(0, .5 + .28209479177387814*a)))
      check(a >= 0 && a <= max && (col.float || Number.isInteger(a)))
      return max === 255 ? byteToLinear[a] : linear(a/max)
    }
  })
  const gs = gaussian ? fields(['scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3','opacity']) : null
  const out = allocate(count, !!channels, gaussian)
  const decoder = new TextDecoder()
  let parts: string[] = [], cursor = start
  for (let i=0; i<count; i++) {
    if (ascii) {
      check(cursor < bytes.length)
      let next = bytes.indexOf(10,cursor)
      if (next < 0) next = bytes.length
      check(next - cursor < 65536)
      parts = decoder.decode(bytes.subarray(cursor,next)).trim().split(/\s+/)
      check(parts.length === columns.size)
      cursor = next + 1
    }
    xyz(out,3*i,x(),y(),z())
    if (rgb) for (let c=0;c<3;c++) out.color![3*i+c] = rgb[c]()
    if (gs) {
      const a = gs[7]()
      check(Number.isFinite(a))
      shape(out,i, Math.exp(gs[0]()),Math.exp(gs[1]()),Math.exp(gs[2]()),
        gs[3](),gs[4](),gs[5](),gs[6](),1/(1+Math.exp(-a)))
    }
    if (!ascii) cursor += stride
  }
  return out
}

export async function decodePoints(file: File) {
  check(file.size <= budget,tooLarge)
  const view = new DataView(await file.arrayBuffer())
  return /\.splat$/i.test(file.name) ? splat(view) : ply(view)
}
