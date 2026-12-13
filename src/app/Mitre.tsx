import { ArrowRight } from 'lucide-react'
import type { ButtonHTMLAttributes, MouseEvent, PointerEvent, ReactNode } from 'react'

type Action = Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'title' | 'onClick'>
// A link with onClick keeps its address for the prerendered page and for a
// new tab. The handler decides whether to follow it.
type Link = { href: string; onClick?: (e: MouseEvent<HTMLAnchorElement>) => void }
type Props = { children: ReactNode; secondary?: boolean; endIcon?: ReactNode } & (Link | Action)

function endContact({ currentTarget, isPrimary }: PointerEvent<HTMLElement>) {
  if (isPrimary) currentTarget.removeAttribute('data-touch')
}

// One measurement at contact. The paper darkens where pressed, even if the
// target is an icon. Safari can defer :active until the end of a touch.
export const paperContact = {
  onPointerDown(e: PointerEvent<HTMLElement>) {
    if (!e.isPrimary || e.button !== 0 || e.currentTarget.matches(':disabled')) return
    const el = e.currentTarget
    el.style.setProperty('--contact', (e.clientX - el.getBoundingClientRect().left) + 'px')
    if (e.pointerType === 'touch') el.setAttribute('data-touch', '')
  },
  onPointerUp: endContact,
  onPointerCancel: endContact,
  onLostPointerCapture: endContact,
}

// Keep the route transition hooks on the stationary button. Only the
// overlapping end of the strip moves.
export function Mitre({ children, endIcon, ...action }: Props) {
  const icon = endIcon ?? (!action.secondary && <ArrowRight className="advance" aria-hidden />)
  const className = action.secondary ? 'mitre import-action crepe' : 'mitre launch crepe crepe-primary'
  if ('href' in action) return <a className={className} {...paperContact} href={action.href} onClick={action.onClick}>{children}{icon}</a>
  return (
    <button className={className} {...paperContact} type="button" disabled={action.disabled} title={action.title} onClick={action.onClick}>
      {children}{icon}
    </button>
  )
}
