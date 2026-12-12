import { cubicBezier } from 'framer-motion'
import '../styles/startMorph.css'

const curve = [.45, 0, .14, 1] as const
export const glide = 'cubic-bezier(' + curve.join(',') + ')'
const position = cubicBezier(...curve)
const ns = 'http://www.w3.org/2000/svg'

// The two viewBoxes have different margins. Register their model origins,
// not the bounds of the artwork (the scan includes space for callouts).
function align(layer: SVGSVGElement, target: SVGSVGElement) {
  const a = layer.getScreenCTM()!
  const b = target.getScreenCTM()!
  const { left, top } = layer.getBoundingClientRect()
  const scale = b.a / a.a
  const dx = b.e - left + scale * (left - a.e)
  const dy = b.f - top + scale * (top - a.f)
  const base = getComputedStyle(layer).transform
  return (t: number) => {
    layer.style.transform = (base === 'none' ? '' : base) +
      ` translate(${dx * t}px,${dy * t}px) scale(${1 + (scale - 1) * t})`
  }
}

// Every paint has the same moving registration line, in room coordinates.
// Each path supplies its own two inks. A single mesh stays in view throughout.
type Play = (el: Element, from: Keyframe, to: Keyframe, start: number, end: number) => Animation
function reink(sheet: SVGSVGElement, blueprint: SVGSVGElement, grid: SVGSVGElement, clock: Animation, play: Play) {
  const defs = document.createElementNS(ns, 'defs')
  const pass = document.createElementNS(ns, 'linearGradient')
  pass.id = 'retwin-pass'
  pass.setAttribute('gradientUnits', 'userSpaceOnUse')
  pass.setAttribute('x2', '8')
  pass.setAttribute('y2', '-25')
  defs.append(pass)
  const paints = new Map<string, string>()
  function ink(from: string, to: string) {
    const key = from + '/' + to
    if (!paints.has(key)) {
      const paint = document.createElementNS(ns, 'linearGradient')
      paint.id = 'retwin-ink-' + paints.size
      paint.setAttribute('href', '#' + pass.id)
      for (const [i, color] of [to, from].entries()) {
        const stop = document.createElementNS(ns, 'stop')
        stop.setAttribute('offset', String(i))
        stop.setAttribute('stop-color', color === 'none' ? 'transparent' : color)
        paint.append(stop)
      }
      paints.set(key, `url(#${paint.id})`)
      defs.append(paint)
    }
    return paints.get(key)!
  }

  const painted: [SVGElement, 'fill' | 'stroke'][] = []
  for (const path of sheet.querySelectorAll<SVGGraphicsElement>('[data-ink]')) {
    const source = blueprint.querySelector<SVGGraphicsElement>(`[data-ink="${path.dataset.ink}"]`)
    if (!source) continue
    for (const name of ['fill', 'stroke'] as const) {
      const from = source.getAttribute(name)
      const to = path.getAttribute(name)
      if (from && to && from !== to) {
        path.style[name] = ink(from, to)
        painted.push([path, name])
      }
    }

    if (path.dataset.ink === 'key') {
      const scale = source.getBBox().width / path.getBBox().width
      play(path, { transform: `scale(${scale})` }, { transform: 'none' }, .45, .74)
    }
    // Keep the current projection strength if Try is pressed during the intro.
    const from: Keyframe = {}, to: Keyframe = {}
    for (const name of ['stroke-width', 'stroke-opacity', 'stroke-dasharray', 'fill-opacity', 'opacity']) {
      const first = source.getAttribute(name)
      const last = path.getAttribute(name)
      if (first && last && first !== last) {
        const key = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
        from[key] = first
        to[key] = last
      }
    }
    if (Object.keys(from).length) play(path, from, to, .08, .76)
  }
  // Move the full grid with the room origin until the measured grid takes
  // over. Update the vectors and ink together to avoid resampling a bitmap.
  const placeSheet = align(sheet, blueprint)
  const placeGrid = align(grid, sheet)
  sheet.prepend(defs)
  let handle: number
  function print() {
    const t = clock.effect!.getComputedTiming().progress ?? 0
    const distance = position(t)
    placeSheet(1 - distance)
    placeGrid(distance)
    pass.setAttribute('gradientTransform', `translate(0 ${575 - 937 * t})`)
    handle = requestAnimationFrame(print)
  }
  print()
  return () => {
    cancelAnimationFrame(handle)
    grid.style.removeProperty('transform')
    sheet.style.removeProperty('transform')
    for (const [path, name] of painted) path.style.removeProperty(name)
    defs.remove()
  }
}

export function animateLayers(home: HTMLElement, setup: HTMLElement, enter: boolean, finish: () => void) {
  const blueprint = home.querySelector<SVGSVGElement>('.projected-room')
  const grid = home.querySelector<SVGSVGElement>('.projected-grid')
  const sheet = setup.querySelector<SVGSVGElement>('.page-0 .section-drawing')
  if (!blueprint?.getScreenCTM()?.a || !grid?.getScreenCTM()?.a || !sheet?.getScreenCTM()?.a) return
  home.classList.add('printing-home')
  setup.classList.add('printing-setup')
  const animations: Animation[] = []
  function play(el: Element, from: Keyframe, to: Keyframe, start = 0, end = 1, easing = glide) {
    const animation = el.animate([
      { ...from, offset: 0 }, { ...from, offset: start, easing },
      { ...to, offset: end }, { ...to, offset: 1 },
    ], {
      id: 'retwin-start', duration: enter ? 780 : 610, direction: enter ? 'normal' : 'reverse', fill: 'both',
    })
    animations.push(animation)
    return animation
  }
  function fade(root: Element, selector: string, start: number, end: number, y = 0) {
    const shown = y ? { opacity: 1, translate: '0 0' } : { opacity: 1 }
    const hidden = y ? { opacity: 0, translate: `0 ${y}px` } : { opacity: 0 }
    const out = root === home
    for (const el of root.querySelectorAll(selector))
      play(el, out ? shown : hidden, out ? hidden : shown, start, end, 'ease-in-out')
  }

  const clock = play(home, { backgroundColor: 'var(--retwin-blueprint)' }, { backgroundColor: 'var(--surface)' }, .15, .62)
  const clearInk = reink(sheet, blueprint, grid, clock, play)
  // A second tap on the outgoing legend must never trigger a file picker.
  play(enter ? setup : home, { pointerEvents: enter ? 'none' : 'auto' }, { pointerEvents: enter ? 'auto' : 'none' }, .44, .5)
  // Pull the blue ground away first. The finite grid and its marks come
  // through as the ink reaches the wall, followed by the annotation lines.
  fade(home, '.home-art', .13, .47)
  fade(home, 'header', .14, .37)
  fade(home, 'footer', .05, .35, 12)
  fade(home, ':is(.launch-text, .layout-copy) > :not(.launch-actions, noscript), .layout-list', .11, .36, -21)
  fade(setup, '.room-grid', .32, .63)
  fade(setup, 'header, .setup-track', .35, .63)
  fade(setup, '.room-detail', .61, .88)
  fade(setup, '.setup-copy h1, .setup-copy .lead', .32, .58, 15)
  fade(setup, '.setup-copy > :not(h1, .lead, .launch-actions), .drop-scan > span', .47, .8, 7)
  fade(setup, '.room-leaders', .53, .66)
  for (const path of sheet.querySelectorAll('.room-leaders path'))
    play(path, { strokeDashoffset: 1 }, { strokeDashoffset: 0 }, .54, .94)
  fade(setup, '.room-labels', .72, 1)

  // Both physical faces follow the same path. Pass the new print over the
  // old one in the same direction as the room, without a blank exposure.
  for (const kind of ['launch', 'import-action']) {
    const a = home.querySelector('.launch-actions .mitre.' + kind)
    const b = setup.querySelector('.launch-actions .mitre.' + kind)
    if (!a || !b) continue
    const first = a.getBoundingClientRect(), last = b.getBoundingClientRect()
    const dx = last.x - first.x, dy = last.y - first.y
    play(a, { transform: 'none' }, { transform: `translate(${dx}px,${dy}px)` })
    play(b, { transform: `translate(${-dx}px,${-dy}px)` }, { transform: 'none' })
    const start = kind === 'launch' ? .21 : .28
    play(b, { maskPosition: '0% 0%' }, { maskPosition: '0% 100%' }, start, start + .23, 'ease-in-out')
  }

  clock.finished.then(finish, finish)
  return () => {
    home.classList.remove('printing-home')
    setup.classList.remove('printing-setup')
    clearInk()
    for (const animation of animations) animation.cancel()
  }
}
