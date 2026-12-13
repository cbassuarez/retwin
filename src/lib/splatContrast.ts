import { Color, Matrix4, Vector3, Vector4, type BufferGeometry } from 'three'

export const blueprint = 0x0059bd, citron = 0xbef21a
export const sampleLimit = 64

// Compare each patch separately in OKLab. Lightness alone misses, for
// example, the difference between a blue wall and warm wood of similar value.
function lab({r,g,b}: Color) {
  const l = Math.cbrt(.41222147*r + .53633254*g + .05144599*b)
  const m = Math.cbrt(.21190350*r + .68069955*g + .10739696*b)
  const s = Math.cbrt(.08830246*r + .28171884*g + .62997870*b)
  return new Vector3(
    .21045426*l + .79361779*m - .00407205*s,
    1.97799850*l - 2.42859221*m + .45059371*s,
    .02590404*l + .78277177*m - .80867577*s,
  )
}
const blueLab = lab(new Color(blueprint)), citronLab = lab(new Color(citron))

// Positive means citron stands out more. Ignore clear pixels on failed reads.
export function contrastScore(pixels: Uint8Array | Uint8ClampedArray, count: number) {
  let total = 0, valid = 0
  const color = new Color()
  for (let i=0; i<count*4; i+=4) {
    if (!pixels[i+3]) continue
    const patch = lab(color.setHex((pixels[i]<<16) | (pixels[i+1]<<8) | pixels[i+2]))
    total += patch.distanceTo(citronLab) - patch.distanceTo(blueLab)
    valid++
  }
  return valid ? total/valid : undefined
}

// Decide immediately on first sight. For live video, require two clear
// wins in a row before switching, so exposure noise cannot toggle the tint.
export class SplatContrast {
  private current?: number
  private pending = false
  choose(score: number | undefined, live: boolean) {
    const next = score !== undefined && score > 0 ? citron : blueprint
    if (score === undefined || !Number.isFinite(score) || next === this.current ||
        (this.current !== undefined && Math.abs(score) < .035)) {
      this.pending = false
    } else if (live && this.current !== undefined && !this.pending) {
      this.pending = true
    } else {
      this.current = next
      this.pending = false
    }
    return this.current ?? blueprint
  }
}

// Pick a bounded subset before Gaussian sorting replaces the draw index.
// Probes stay in the twin's local metric frame through drags and anchor shifts.
export function splatProbes(parts: {geometry:BufferGeometry; matrix:Matrix4}[]) {
  const ranges = parts.map(({geometry:g,matrix}) => {
    const {start,count} = g.drawRange
    const available = (g.index?.count ?? g.attributes.position.count) - start
    return {g,matrix,start,length:Math.max(0,Math.min(available,count))}
  })
  const total = ranges.reduce((n,r)=>n+r.length,0)
  const stride = Math.max(1,total/1024)
  const probes:Vector3[] = []
  // Vary the position within each stratum. A fixed stride can hit the
  // same column on every row of an organized depth scan.
  let stratum = 0, offset = 0
  const index = () => (stratum + ((.5 + stratum*.61803398875) % 1))*stride
  for (const {g,matrix,start,length} of ranges) {
    const {position,color,splatOpacity} = g.attributes
    for (; index()<offset+length; stratum++) {
      const j = start + Math.floor(index()-offset), i = g.index ? g.index.getX(j) : j
      if ((splatOpacity && splatOpacity.getX(i)<=.001) || (color?.itemSize===4 && color.getW(i)<=.001)) continue
      const p = new Vector3().fromBufferAttribute(position,i).applyMatrix4(matrix)
      probes.push(p)
    }
    offset += length
  }
  return probes
}

// Sample occupied screen cells, so dense geometry does not outvote a
// larger visible surface. UVs are bottom-left, as in the XR camera texture.
export function projectedSamples(probes: Vector3[], clip: Matrix4) {
  const p = new Vector4(), cells = new Set<number>(), uv:number[] = []
  for (const v of probes) {
    p.set(v.x,v.y,v.z,1).applyMatrix4(clip)
    if (!(p.w>0 && Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<=p.w)) continue
    const u = .5+.5*p.x/p.w, vCoord = .5+.5*p.y/p.w
    const key = Math.floor(u*48) + 49*Math.floor(vCoord*48)
    if (cells.has(key)) continue
    cells.add(key)
    uv.push(u,vCoord)
  }
  if (uv.length<=sampleLimit*2) return uv
  const subset:number[] = []
  for (let i=0; i<sampleLimit; i++) {
    const j = 2*Math.floor((i+.5)*uv.length/(2*sampleLimit))
    subset.push(uv[j],uv[j+1])
  }
  return subset
}
