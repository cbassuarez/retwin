import type { ButtonHTMLAttributes, PointerEvent, ReactNode } from 'react'
import { useMotionTemplate, useSpring } from 'framer-motion'
import * as m from 'framer-motion/m'
import { useReducedMotion } from './motion'

type Action = Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'title' | 'onClick'>
type Props = { children: ReactNode; secondary?: boolean } & ({ href: string } | Action)

const follow = { stiffness: 1050, damping: 36, mass: 0.25 }

/** A fixed ceramic face with separate Blender exposures for the LED states. */
export function Mitre({ children, ...action }: Props) {
  const secondary = action.secondary
  const still = useReducedMotion()
  const x = useSpring(50, follow)
  const y = useSpring(50, follow)
  const mask = useMotionTemplate`radial-gradient(circle ${secondary ? 45 : 58}px at ${x}% ${y}%, black, #000b 38%, transparent), var(--mitre-return)`

  function aim(e: PointerEvent<HTMLElement>) {
    if (still || !e.isPrimary || e.currentTarget.matches(':disabled')) return
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect()
    const u = 100 * (e.clientX - left) / width
    const v = 100 * (e.clientY - top) / height
    // A new contact starts under the finger, even after a pointer left at the other end.
    if (e.type === 'pointermove') {
      x.set(u)
      y.set(v)
    } else {
      x.jump(u)
      y.jump(v)
    }
  }

  // Touch browsers can defer :active until release. Light the cap on
  // contact and let the browser cancel the contact when a scroll starts.
  function endContact(e: PointerEvent<HTMLElement>) {
    if (e.isPrimary) e.currentTarget.removeAttribute('data-touch')
  }

  const surface = {
    className: secondary ? 'mitre import-action' : 'mitre launch',
    onPointerEnter: aim,
    onPointerDown(e: PointerEvent<HTMLElement>) {
      aim(e)
      if (e.isPrimary && e.pointerType === 'touch') e.currentTarget.setAttribute('data-touch', '')
    },
    onPointerUp: endContact,
    onPointerCancel: endContact,
    onLostPointerCapture: endContact,
    onPointerMove: aim,
    onFocus(e: React.FocusEvent<HTMLElement>) {
      if (e.currentTarget.matches(':focus-visible')) {
        x.jump(50)
        y.jump(50)
      }
    },
  }
  const content = <>
    <m.span aria-hidden className="mitre-light" style={{ maskImage: mask, WebkitMaskImage: mask }} />
    {children}
  </>

  if ('href' in action) return <a {...surface} href={action.href}>{content}</a>
  return (
    <button {...surface} type="button" disabled={action.disabled} title={action.title} onClick={action.onClick}>
      {content}
    </button>
  )
}
