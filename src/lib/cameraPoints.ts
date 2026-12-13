import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, Matrix4, Points, ShaderMaterial,
  Vector3, Vector4, type Color, type IUniform,
} from 'three'

/** The visual asset sits under a metric plan transform. Keep imported attributes
 * in native coordinates. All covariance axes pass through the same transform. */
export function isGaussian(g: BufferGeometry) {
  return (['splatScale', 'splatRotation', 'splatOpacity'] as const).every((key,i) => {
    const a = g.getAttribute(key)
    return a && a.itemSize === [3,4,1][i] && a.count === g.attributes.position.count
  })
}

const vertexShader = `
uniform vec2 viewport;
uniform vec3 fallback;
uniform vec3 splatInk;
varying vec4 pigment;
#ifdef SAMPLES
  attribute float radius;
  uniform vec2 levels;
#endif
#ifdef GAUSSIAN
  attribute vec3 splatScale;
  attribute vec4 splatRotation;
  attribute float splatOpacity;
  varying vec3 conic;
  vec3 rotateAxis(vec3 p) {
    vec3 u = splatRotation.xyz;
    return p + 2. * cross(u, cross(u,p) + splatRotation.w*p);
  }
  vec2 projectedAxis(vec3 p, vec4 clip) {
    vec4 d = projectionMatrix * (modelViewMatrix * vec4(rotateAxis(p), 0.));
    return .5*viewport*(d.xy - clip.xy*d.w/clip.w)/clip.w;
  }
#endif
void main() {
  vec4 clip = projectionMatrix * (modelViewMatrix * vec4(position, 1.));
  gl_Position = clip;
  pigment = vec4(fallback, 1.);
  #ifdef USE_COLOR_ALPHA
    pigment = color;
  #elif defined(USE_COLOR)
    pigment.rgb = color;
  #endif
  #ifdef GAUSSIAN
    // Perspective Jacobian times the oriented one-sigma axes. The inverse
    // covariance is expressed in sprite UV space. Add a subpixel filter.
    vec2 a = projectedAxis(vec3(splatScale.x, 0., 0.), clip);
    vec2 b = projectedAxis(vec3(0., splatScale.y, 0.), clip);
    vec2 c = projectedAxis(vec3(0., 0., splatScale.z), clip);
    vec3 x = vec3(a.x, b.x, c.x);
    vec3 y = vec3(a.y, b.y, c.y);
    float xx = dot(x,x) + .3;
    float yy = dot(y,y) + .3;
    float xy = dot(x,y);
    float size = clamp(ceil(6.*sqrt(max(xx,yy))), 2., 96.);
    gl_PointSize = size;
    conic = vec3(yy, -2.*xy, xx) * (size*size / max(.00001, xx*yy-xy*xy));
    pigment.a *= splatOpacity;
    // Keep source shading and opacity while using one hue for the placed model.
    if (splatInk != vec3(0.)) {
      float light = sqrt(clamp(dot(pigment.rgb,vec3(.2126,.7152,.0722)),0.,1.));
      pigment.rgb = splatInk * mix(.55,1.18,light);
    }
  #elif defined(SAMPLES)
    float h = clamp((position.y-levels.x) / levels.y, 0., 1.);
    pigment.rgb = mix(vec3(.15,.46,.81), vec3(.38,.84,.98), h);
    if (splatInk != vec3(0.)) pigment.rgb = splatInk * mix(.75,1.25,h);
    // A scanned floor should not cover the grid and the tape at grazing
    // angles. This applies only to synthetic mesh samples, never real data.
    pigment.a *= mix(.09,1.,smoothstep(.005,.042,abs(position.y)));
    gl_PointSize = clamp(.5*viewport.y*projectionMatrix[1][1]*radius/max(.001,clip.w), 1.6, 52.);
  #else
    #if !defined(USE_COLOR) && !defined(USE_COLOR_ALPHA)
      if (splatInk != vec3(0.)) pigment.rgb = splatInk;
    #endif
    // Actual scan points have no authored extent. Draw one circular sample
    // per source point. Do not fill gaps or apply the mesh's height tint.
    gl_PointSize = clamp(2. + viewport.y*.003/max(.01,clip.w), 2., 6.);
  #endif
}
`

const fragmentShader = `
uniform float visibility;
uniform vec3 splatInk;
varying vec4 pigment;
#ifdef GAUSSIAN
  varying vec3 conic;
#endif
void main() {
  vec2 d = vec2(gl_PointCoord.x-.5, .5-gl_PointCoord.y);
  float weight;
  #ifdef GAUSSIAN
    float r = dot(conic, vec3(d.x*d.x, d.x*d.y, d.y*d.y));
    if (r>9.) discard;
    weight = exp(-.5*r);
  #else
    float r = dot(d,d);
    if (r>.25) discard;
    #ifdef SAMPLES
      weight = .86*exp(-22.*r);
    #else
      weight = 1. - smoothstep(.09, .25, r);
    #endif
  #endif
  gl_FragColor = vec4(pigment.rgb, pigment.a * visibility * weight);
  #ifdef SAMPLES
    if (splatInk == vec3(0.)) return; // original thumbnail gradient is already sRGB
  #endif
  #include <colorspace_fragment>
}
`

// A stable depth bucket sort visits every Gaussian once per direction change.
// Camera translation changes all depths equally, so reuse the last ordering.
// Never reorder the imported attributes or use the scan's own index as scratch.
function depthOrder(g: BufferGeometry) {
  const positions = g.attributes.position
  const ids = g.index
  const n = ids?.count ?? positions.count
  const start = g.drawRange.start, end = Math.min(n, start + g.drawRange.count)
  if (start >= end) return
  const order = new BufferAttribute(new Uint32Array(n), 1).setUsage(DynamicDrawUsage)
  g.setIndex(order)
  const bucket = new Uint16Array(end - start), counts = new Uint32Array(65536)
  g.computeBoundingSphere()
  const bounds = g.boundingSphere!
  const previous = new Vector3()
  const direction = new Vector3()
  return (view: Matrix4) => {
    const m = view.elements
    direction.set(m[2],m[6],m[10]).normalize()
    if (direction.distanceToSquared(previous) < .00003) return
    previous.copy(direction)
    const {x,y,z} = direction
    const offset = direction.dot(bounds.center)
    const k = 32767 / Math.max(bounds.radius, 1e-8)
    counts.fill(0)
    for (let i=start; i<end; i++) {
      const j = ids ? ids.getX(i) : i
      const depth = positions.getX(j)*x + positions.getY(j)*y + positions.getZ(j)*z
      const bin = Math.min(65535, Math.max(0, 32767 + k*(depth-offset))) | 0
      bucket[i-start] = bin
      counts[bin]++
    }
    let cursor = start
    for (let b=0; b<counts.length; b++) {
      const count = counts[b]
      counts[b] = cursor
      cursor += count
    }
    for (let i=start; i<end; i++) order.array[counts[bucket[i-start]]++] = ids ? ids.getX(i) : i
    order.needsUpdate = true
  }
}

export function cameraPoints(g: BufferGeometry, visibility: IUniform<number>, splatInk: Color, levels?: [number, number]) {
  const gaussian = isGaussian(g)
  const material = new ShaderMaterial({
    vertexShader, fragmentShader, transparent: true, depthWrite: false,
    vertexColors: !!g.attributes.color,
    uniforms: {
      visibility, splatInk: { value: splatInk }, viewport: { value: [1,1] }, fallback: { value: [.18,.58,.96] },
      levels: { value: levels ?? [0,1] },
    },
    defines: gaussian ? { GAUSSIAN: 1 } : levels ? { SAMPLES: 1 } : {},
  })
  const points = new Points(g, material)
  // RGB scans describe surfaces. Resolve the nearest sample first so a
  // later point behind it cannot bleed through during a fade. The depth
  // pass shares the exact draw range and buffers, even across nested scans.
  // The grid draws before this pass and tape draws above the twin.
  const translucent = gaussian || g.attributes.color?.itemSize === 4
  const sort = translucent ? depthOrder(g) : undefined
  const viewport = new Vector4(), view = new Matrix4()
  points.onBeforeRender = (renderer, _scene, camera) => {
    renderer.getCurrentViewport(viewport)
    const size = material.uniforms.viewport.value
    size[0] = viewport.z
    size[1] = viewport.w
    sort?.(view.multiplyMatrices(camera.matrixWorldInverse, points.matrixWorld))
  }
  if (!levels && !translucent) {
    const depth = new ShaderMaterial({
      vertexShader, uniforms: material.uniforms, transparent: true,
      colorWrite: false, depthWrite: true,
      fragmentShader: `
        void main() {
          vec2 d = gl_PointCoord - vec2(.5);
          if (dot(d,d) > .20) discard;
          gl_FragColor = vec4(0.);
        }
      `,
    })
    const mask = new Points(g, depth)
    mask.renderOrder = -2.5
    mask.onBeforeRender = points.onBeforeRender
    points.add(mask)
    material.addEventListener('dispose', () => depth.dispose())
  }
  return points
}
