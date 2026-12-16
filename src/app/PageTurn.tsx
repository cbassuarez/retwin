import { Component, type ReactNode } from 'react'
import { animateLayers } from './startMorph'
import { captureLayers, printLayers } from './pageLayers'

const roots = {
  site: '#root > :first-child',
  setup: '#root .setup',
  desk: '#root .stage',
  drawing: '#root .drawing-surface',
}

type Props = {
  scope?: keyof typeof roots
  scene: 'home' | 'about' | 'models' | 'start' | 'loading' | 'plan' | 'field' | 'report' |
    'settings' | 'placement' | 'tags' | 'account' | 'workflow' | 'import' | 'tape' | 'twin' | 'drawing' | 'floor' | 'orbit'
  project?: string
  children: ReactNode
}

let cancel: (() => void) | undefined
let onMount: (() => void) | undefined
export function setupMounted() {
  onMount?.()
}

// Only the room morph needs both complete coordinate systems. Other
// destinations retain individual pieces of ink, never a second live page.
function remember(source: HTMLElement, previous: Props, next: Props) {
  const enter = next.scene === 'start' && ['home', 'models'].includes(previous.scene) && source.querySelector('.projected-room')
  const leave = ['home', 'models'].includes(next.scene) && previous.scene === 'start' && source.querySelector('.page-0 .section-drawing')
  if (!enter && !leave) return captureLayers(source, previous.scope ?? 'site')
  const copy = source.cloneNode(true) as HTMLElement
  const box = source.getBoundingClientRect()
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.classList.add('start-art')
  Object.assign(copy.style, { left: box.x + 'px', top: box.y + 'px', width: box.width + 'px', height: box.height + 'px' })
  return copy
}

// React calls getSnapshotBeforeUpdate after the destination is ready to
// commit, while the outgoing geometry and WebGL renderers still exist.
// A language change, live reading or edit never changes the scene key.
export class PageTurn extends Component<Props, {}, ReturnType<typeof remember> | null> {
  render() { return this.props.children }
  private stop?: () => void
  private root() { return document.querySelector<HTMLElement>(roots[this.props.scope ?? 'site']) }

  getSnapshotBeforeUpdate(previous: Props) {
    if (previous.scene === this.props.scene && previous.project === this.props.project) return null
    cancel?.()
    const source = this.root()
    if (!source || !Element.prototype.animate || matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active), print').matches ||
        this.props.scene === 'loading' || document.hidden) return null
    return remember(source, previous, this.props)
  }

  componentDidUpdate(previous: Props, _: unknown, snapshot?: ReturnType<typeof remember> | null) {
    if (!snapshot) return
    const target = this.root()
    if (!target) return
    const { scene } = this.props
    const copy = snapshot instanceof HTMLElement ? snapshot : null
    let waiting: HTMLElement | undefined
    const controller = new AbortController()
    const { signal } = controller
    let release: (() => void) | undefined
    let deadline: number
    const finish = () => {
      if (signal.aborted) return
      controller.abort()
      clearTimeout(deadline)
      this.stop = cancel = onMount = undefined
      release?.()
      copy?.remove()
      waiting?.remove()
    }
    this.stop = cancel = finish
    for (const event of ['resize', 'keydown', 'pagehide', 'beforeprint', 'wheel', 'touchmove'])
      window.addEventListener(event, finish, { signal, passive: true })
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', finish, { signal })
    const ready = () => {
      onMount = undefined
      clearTimeout(deadline)
      waiting?.remove()
      if (snapshot instanceof HTMLElement) {
        const enter = scene === 'start'
        release = animateLayers(enter ? snapshot : target, enter ? target : snapshot, enter, finish)
        if (release) return
      }
      // The installed library can acquire a saved layout while setup is open.
      // In that case there is no longer a matching room to register.
      const layers = snapshot instanceof HTMLElement ? captureLayers(snapshot, 'site') : snapshot
      copy?.remove()
      release = printLayers(layers, target, previous.scene, scene, finish)
    }
    if (copy) document.body.append(copy)
    if (scene === 'start' && !target.querySelector('.setup-track')) {
      // Keep the outgoing ink in place over the lazy fallback. Reuse
      // these same nodes once the new drawing has a measurable size.
      if (!(snapshot instanceof HTMLElement)) {
        waiting = document.createElement('div')
        waiting.className = 'ink-wait'
        waiting.inert = true
        waiting.setAttribute('aria-hidden', 'true')
        for (const piece of [snapshot.heading, snapshot.lead, snapshot.art, snapshot.button])
          if (piece) waiting.append(piece.node)
        document.body.append(waiting)
      }
      onMount = ready
      deadline = window.setTimeout(finish, 650)
    } else ready()
  }

  componentWillUnmount() { this.stop?.() }
}
