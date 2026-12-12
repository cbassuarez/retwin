import { CanvasTexture, Float32BufferAttribute, Group, LinearFilter, Mesh } from 'three'
import { surveyGrid } from './surveyGrid'
import type { Barrier, Point, Pose } from './gridSnap'

const span = 16, resolution = 768, scale = resolution / span

// One mask for all three ink layers. Every polygon is in the tracking frame.
// This texture is only for display. Placement always uses the original geometry.
export function paintFloor(ctx: CanvasRenderingContext2D, basis: Pose, floors: Point[][], walls: Barrier[], hit?: Point) {
  const {x,z,yaw}=basis, c=Math.cos(yaw), s=Math.sin(yaw)
  ctx.resetTransform()
  ctx.fillStyle='black'
  ctx.fillRect(0,0,resolution,resolution)
  ctx.setTransform(scale*c,scale*s,-scale*s,scale*c,
    scale*(span/2-c*x+s*z),scale*(span/2-s*x-c*z))
  function polygon(points: Point[]){
    if (points.length<3) return
    ctx.beginPath()
    ctx.moveTo(points[0].x,points[0].z)
    for(let i=1;i<points.length;i++) ctx.lineTo(points[i].x,points[i].z)
    ctx.closePath()
    ctx.fill('evenodd')
  }
  ctx.fillStyle='white'
  // A hit-only device gets a local reference near the observed floor.
  // Its ink stays in register as more of the lattice comes into view.
  if(!floors.length){
    const center=hit??basis
    ctx.beginPath()
    ctx.arc(center.x,center.z,2,0,Math.PI*2)
    ctx.fill()
  }
  for(const patch of floors) polygon(patch)
  ctx.fillStyle='black'
  for(const {a,b,normal,obstacle} of walls){
    if(obstacle){polygon(obstacle);continue}
    // Leave the end of a partition open, including actual doorways.
    const depth=span+Math.hypot(a.x-x,a.z-z)
    const behind=(p:Point)=>({x:p.x-depth*normal.x,z:p.z-depth*normal.z})
    polygon([a,b,behind(b),behind(a)])
  }
}

export class XRGrid extends Group {
  private mask?: CanvasTexture
  private context?: CanvasRenderingContext2D
  private drawnAt=-Infinity
  private fallback?:Point
  constructor(){
    super()
    this.name='Floor grid'
    this.add(...surveyGrid(span,span,false,true).children)
    if(typeof document==='undefined')return
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=resolution
    const ctx=canvas.getContext('2d',{alpha:false})
    if(!ctx){this.clear();return}
    this.context=ctx
    const mask=this.mask=new CanvasTexture(canvas)
    mask.flipY=false
    mask.generateMipmaps=false
    mask.minFilter=LinearFilter
    for(const layer of this.children) if(layer instanceof Mesh){
      const pos=layer.geometry.getAttribute('position')
      const uv=new Float32Array(pos.count*2)
      for(let i=0;i<pos.count;i++){
        uv[i*2]=.5+pos.getX(i)/span
        uv[i*2+1]=.5+pos.getZ(i)/span
      }
      layer.geometry.setAttribute('uv',new Float32BufferAttribute(uv,2))
      layer.material.alphaMap=mask
    }
  }
  reset(){
    this.visible=false
    this.drawnAt=-Infinity
    this.fallback=undefined
  }
  update(basis:Pose,floors:Point[][],walls:Barrier[],time:number,hit?:Point){
    if(!this.context||!this.mask)return
    if(hit)this.fallback=hit
    if(time-this.drawnAt<100)return
    paintFloor(this.context,basis,floors,walls,this.fallback)
    this.mask.needsUpdate=true
    this.drawnAt=time
  }
  dispose(){this.mask?.dispose()}
}
