import { glide } from './startMorph'
import '../styles/pageLayers.css'

// Only the two off-camera model viewers supply a final frame. Repaint on
// demand rather than keeping WebGL drawing buffers alive while orbiting.
export const modelFrames = new WeakMap<HTMLCanvasElement, () => void>()
type Scope = 'site' | 'setup' | 'desk' | 'drawing'

const artwork = [
  '.projected-room', '.about-drawing', '.project-lines', '.section-drawing',
  '.sp-model > canvas:first-child', '.draft-canvas canvas', '.scan-preview canvas',
  '.compare-view svg', '.placement-demo svg',
].join(',')
const title = 'h1, .sp-panel h2, .desk-heading h2, .about-copy h2, .step-page h2, .rg header h2, .room-page header h2, .account-page header h2'
const face = '.launch-actions .mitre.launch, .about-links .mitre.launch, .setup-bottom .mitre.launch'
const tape = '.setup-roll > .tape-roll, .setup-roll > svg[role=img], .sp-roll .tape-roll, .sp-roll svg[role=img]'
const blue = 'var(--retwin-blueprint)'

function visible(root: Element, selector: string) {
  return [...root.querySelectorAll<HTMLElement | SVGSVGElement>(selector)].filter(el => {
    const rect = el.getBoundingClientRect()
    return rect.width && rect.height && rect.top < innerHeight && rect.bottom > 0 &&
      rect.left < innerWidth && rect.right > 0 && !el.closest('dialog')
  })
}

// Keep only the visible, non-interactive artwork. The heading and button
// keep their real font metrics, including translated and wrapped lines.
function retain(source?: HTMLElement | SVGSVGElement) {
  if (!source) return
  const box = source.getBoundingClientRect()
  const css = getComputedStyle(source)
  const node = source.cloneNode(true) as HTMLElement | SVGSVGElement
  if (source instanceof HTMLCanvasElement && node instanceof HTMLCanvasElement) {
    // Limit the transient surface even on a large high-density monitor.
    const scale = Math.min(devicePixelRatio, 1600 / Math.max(box.width, box.height))
    node.width = Math.round(box.width * scale)
    node.height = Math.round(box.height * scale)
    try {
      modelFrames.get(source)?.()
      node.getContext('2d')?.drawImage(source, 0, 0, node.width, node.height)
    } catch { return } // the GPU context may already be lost
  }
  node.removeAttribute('id')
  for (const el of node.querySelectorAll('input,button,video,dialog')) el.remove()
  const spans = source.querySelectorAll('span')
  node.querySelectorAll('span').forEach((item, i) => {
    const span = getComputedStyle(spans[i])
    item.style.color = span.color
    item.style.display = span.display
  })
  Object.assign(node.style, {
    position: 'absolute', inset: 'auto', left: box.left + 'px', top: box.top + 'px',
    width: box.width + 'px', height: box.height + 'px', maxHeight: 'none', maxWidth: 'none',
    margin: '0', transform: 'none', color: css.color, font: css.font, letterSpacing: css.letterSpacing,
    fontSize: css.fontSize, fontWeight: css.fontWeight, fontFamily: css.fontFamily,
    lineHeight: css.lineHeight, textWrap: css.textWrap, overflow: css.overflow, textAlign: css.textAlign,
  })
  return { node, box }
}

export function captureLayers(root: HTMLElement, scope: Scope) {
  const marketing = root.matches('.welcome-marketing')
  const art = visible(root, artwork)[0]
  return {
    scope, marketing, scrolled: scrollY > 0,
    heading: retain(visible(root, title)[0]),
    lead: retain(visible(root, '.lead')[0]),
    art: retain(art),
    model: !!art?.closest('.sp-model'),
    button: retain(visible(root, face)[0]),
    roll: retain(visible(root, tape)[0]),
  }
}

export function printLayers(old: ReturnType<typeof captureLayers>, root: HTMLElement, from: string, to: string, finish: () => void) {
  const marketing = root.matches('.welcome-marketing')
  const outgoing = document.createElement('div')
  outgoing.className = 'ink-transfer'
  outgoing.inert = true
  outgoing.setAttribute('aria-hidden', 'true')
  const site = old.scope === 'site'
  const sameCopy = old.scope === 'setup' && ['drawing','twin'].includes(from) && ['drawing','twin'].includes(to)
  // Setup's focus effect runs after its child commits. Measure the new
  // positions at the top of the step even if the user scrolled to Continue.
  if (old.scope === 'setup' && !sameCopy && old.scrolled) window.scrollTo(0, 0)
  const reverse = (from === 'settings' && to === 'plan') || (to === 'settings' && from !== 'plan') || to === 'home' || to === 'models' || to === 'import' || from === 'tape' || from === 'drawing' || from === 'orbit'
  const duration = site ? (reverse ? 560 : 670) : old.scope === 'drawing' ? 355 : 475
  const all: Animation[] = []
  function play(el: Element, a: Keyframe, b: Keyframe, start = 0, end = 1, ease = glide) {
    const animation = el.animate([
      { ...a, offset: 0 }, { ...a, offset: start, easing: ease },
      { ...b, offset: end }, { ...b, offset: 1 },
    ], { duration, fill: 'both', id: 'retwin-page' })
    all.push(animation)
    return animation
  }
  // A separate ink front for each layer. The angle matches the projected
  // floor axes. A return travels back down the sheet.
  function ink(el: Element, incoming: boolean, start: number, end: number) {
    const paint = incoming !== reverse ? 'black 45%, transparent 55%' : 'transparent 45%, black 55%'
    const mask = { maskImage: 'linear-gradient(18deg, ' + paint + ')', maskSize: '320% 320%', maskRepeat: 'no-repeat' }
    const top = { ...mask, maskPosition: '100% 0%' }
    const bottom = { ...mask, maskPosition: '0% 100%' }
    play(el, reverse ? bottom : top, reverse ? top : bottom, start, end, 'cubic-bezier(.36,.08,.28,1)')
  }
  function reveal(selector: string, start: number, end: number, rise = 0) {
    for (const el of visible(root, selector)) {
      play(el, { opacity: 0, translate: '0 ' + (reverse ? -rise : rise) + 'px' }, { opacity: 1, translate: '0 0' }, start, end)
    }
  }
  function transfer(piece: ReturnType<typeof retain>, into: Element | undefined, resize: boolean) {
    if (!piece) return
    const { box, node } = piece
    outgoing.append(node)
    if (!into) return
    const target = into.getBoundingClientRect()
    const x = target.left + target.width / 2 - box.left - box.width / 2
    const y = target.top + target.height / 2 - box.top - box.height / 2
    const scale = resize ? Math.min(target.width / box.width, target.height / box.height) : 1
    const transform = `translate(${x}px,${y}px) scale(${scale})`
    play(node, { transform: 'none' }, { transform })
  }

  // Only change the paper when crossing the marketing / planner boundary.
  // Live camera imagery never enters the transfer layer.
  if (old.marketing !== marketing) {
    const ground = document.createElement('div')
    ground.style.backgroundColor = old.marketing ? blue : 'white'
    outgoing.append(ground)
    play(ground, { opacity: 1 }, { opacity: 0 }, 0, .54, 'ease-in-out')
  }
  const heading = visible(root, title)[0]
  // Mask the viewport, including its paper and any lazy canvas that
  // mounts while the roll or drawing is moving into position.
  const model = visible(root, '.sp-scene, .sp-view')[0]
  const art = model ?? visible(root, artwork)[0] ?? visible(root, '.drawing-surface')[0]
  const sameModel = model && old.model && old.art
  const button = visible(root, face)[0]
  if (!sameCopy) {
    if (old.lead) {
      outgoing.append(old.lead.node)
      ink(old.lead.node, false, 0, .38)
    }
    if (old.heading) {
      transfer(old.heading, undefined, false)
      ink(old.heading.node, false, 0, .46)
    }
    if (heading) {
      ink(heading, true, .22, .77)
      play(heading, { color: marketing ? 'var(--retwin-citron)' : blue }, { color: getComputedStyle(heading).color }, .33, .84)
    }
  }
  if (old.art) {
    transfer(old.art, art, true)
    ink(old.art.node, false, sameModel ? .54 : .05, sameModel ? 1 : .82)
  }
  if (art) {
    ink(art, true, sameModel ? .54 : .05, sameModel ? 1 : .82)
    if (art.matches('.about-drawing')) play(art, { color: 'var(--retwin-citron)' }, { color: getComputedStyle(art).color }, .32, .88)
  } else if (old.scope === 'drawing') ink(root, true, .08, .82)
  if (old.button && button) {
    transfer(old.button, button, false)
    const dest = button.getBoundingClientRect()
    const dx = old.button.box.left - dest.left + (old.button.box.width - dest.width) / 2
    const dy = old.button.box.top - dest.top + (old.button.box.height - dest.height) / 2
    play(button, { transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' })
    ink(old.button.node, false, .21, .65)
    ink(button, true, .21, .65)
  } else if (old.button) {
    outgoing.append(old.button.node)
    ink(old.button.node, false, 0, .45)
  } else if (button) ink(button, true, .25, .76)
  // The stock thumbnail and full-size roll are two views of one object.
  // Pass it between them independently of the model behind it.
  const roll = visible(root, tape)[0]
  if (old.roll && !sameCopy) {
    transfer(old.roll, roll, true)
    if (roll) {
      play(old.roll.node, { opacity: 1 }, { opacity: 0 }, .59, .88)
      play(roll, { opacity: 0 }, { opacity: 1 }, .57, .82)
    } else ink(old.roll.node, false, 0, .43)
  } else if (roll && !sameCopy) {
    ink(roll, true, .08, .82)
  }

  if (site) {
    if (marketing !== old.marketing || old.scrolled || from === 'start') reveal('header', .27, .75)
    else reveal('header nav', .15, .66)
    reveal('.launch-text > :not(h1,.launch-actions), .layout-copy > :not(h1,.launch-actions), .about-opening > :not(h1,.about-links), .about-links .about-link, .launch-actions > :not(.launch), .report-review article > :not(h1)', .22, .77, 10)
    reveal('footer, .layout-list, .about-band, .about-steps, .about-close', .24, .91, 12)
    reveal('.setup-track, .flow-dock', .2, .7)
  } else if (old.scope === 'setup' && old.scrolled && !sameCopy) {
    const header = root.closest('.welcome')?.querySelector('header')
    if (header) ink(header, true, .22, .79)
    reveal('.setup-track', .27, .72)
  }
  if (!sameCopy) reveal('.setup-copy > :not(h1,.launch-actions), .sp-panel > :not(h2), .desk-panel, .drop-scan > span, .step-page .step-body, .rg-scroll, .room-scroll, .account-page section', .22, .8, 9)
  if (!sameCopy) reveal(button ? '.setup-bottom > :not(.launch)' : '.setup-bottom', .43, .95, 6)
  reveal('.setup-roll > :not(canvas,svg), .drawing-bar, .sp-return, .sp-tools, .draft-tools, .scan-preview-tools', .43, .95, 6)
  if (to === 'field') reveal('.stage-controls, .stage-legend', .12, .77)
  document.body.append(outgoing)
  const clock = play(outgoing, { opacity: 1 }, { opacity: 1 })
  clock.finished.then(finish, finish)
  return () => {
    for (const a of all) a.cancel()
    outgoing.remove()
  }
}
