import { useMemo } from 'react'
import { locale, t } from '../i18n'
import type { SessionThing } from '../lib/session'
import { DesktopOpen, projectGroups } from './DesktopOpen'
import { GuideIcon } from './GuideIcon'
import { ChevronRight } from './icons'
import { Mitre } from './Mitre'
import { AboutGrid, HomeDrawing } from './SectionDrawing'

// Fit the user's lines to the same oblique axes as the survey grid.
// Everything is drawn locally and only while this project is on Home.
function footprint(session: SessionThing) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  const lines = session.features.layout.properties.lines.map(line => line.pts.map(([x, y, z]) => {
    const u = .94 * x - .66 * z
    const v = .3 * x + .43 * z - y
    left = Math.min(left, u)
    top = Math.min(top, v)
    right = Math.max(right, u)
    bottom = Math.max(bottom, v)
    return [u, v]
  }))
  const scale = Math.min(444 / (right - left), 276 / (bottom - top))
  if (!Number.isFinite(scale) || scale <= 0) return ''
  return lines.filter(line => line.length > 1).map(line => 'M' + line.map(([u, v]) =>
    (256 + (u - (left + right) / 2) * scale).toFixed(1) + ',' +
    (185 + (v - (top + bottom) / 2) * scale).toFixed(1)
  ).join('L')).join('')
}

function LayoutArt({ session }: { session?: SessionThing }) {
  const path = useMemo(() => session && footprint(session), [session])
  if (!session) return <HomeDrawing />
  return <div className="project-art" aria-hidden>
    <AboutGrid />
    {path && <svg className="project-lines" viewBox="0 0 512 370" fill="none">
      <path stroke="currentColor" strokeWidth="2" d="M6 40V6H40 M472 6H506V40 M506 330V364H472 M40 364H6V330" />
      <path stroke="currentColor" strokeDasharray="9 5 2 5" opacity=".6" d="M0 185H512 M256 0V370" />
      <path stroke="#003478" strokeWidth="10" strokeLinejoin="round" d={path} transform="translate(0 3)" />
      <path stroke="var(--retwin-citron)" strokeWidth="9" strokeLinejoin="round" d={path} />
    </svg>}
  </div>
}

function Timestamp({ project }: { project: SessionThing }) {
  const { handoff, updatedAt } = project.attributes
  const when = handoff?.kind === 'report' ? handoff.reportedAt : updatedAt
  return <time dateTime={when}>{new Date(when).toLocaleString(locale(), {dateStyle:'medium', timeStyle:'short'})}</time>
}

export function InstalledLayouts({ready, recent, sessions, onResume, onOpen, onImport}: {
  ready: boolean
  recent?: SessionThing
  sessions: SessionThing[]
  onResume: () => void
  onOpen: (project: SessionThing) => void
  onImport: (project: SessionThing) => Promise<void>
}) {
  if (!ready) return <p className="lead" role="status">{t('Opening layouts…')}</p>
  const report = recent?.attributes.handoff?.kind === 'report'
  const groups = projectGroups(sessions.filter(s => s.thingId !== recent?.thingId))
  return <>
    <div className="layout-intro">
      <LayoutArt session={recent} />
      <div className="layout-copy">
        {recent && <p className="layout-date">{t('On this device')} · <Timestamp project={recent} /></p>}
        <h1>{recent ? recent.attributes.name || t('Untitled layout') : t('Your layouts')}</h1>
        {!recent && <p className="lead">{t('Start with a 3D file or import a session from another device.')}</p>}
        <div className="launch-actions">
          {recent
            ? <Mitre onClick={onResume}>{report ? t('Review report') : t('Resume layout')} <ChevronRight className="advance" /></Mitre>
            : <Mitre href="#start">{t('New layout')} <ChevronRight className="advance" /></Mitre>}
          <DesktopOpen secondary onImport={onImport} ready={ready} />
        </div>
        {recent && <a href="#start" className="new-layout"><GuideIcon name="layout" />{t('New layout')}</a>}
      </div>
    </div>
    {groups.map(group => <section className="layout-list" key={group.label}>
      <h2>{t(group.label)}</h2>
      {group.items.map(item => <button type="button" key={item.thingId} onClick={() => onOpen(item)}>
        <GuideIcon name={item.attributes.handoff?.kind === 'report' ? 'files' : 'layout'} />
        <span>{item.attributes.name || t('Untitled layout')}</span>
        <small><Timestamp project={item} /> · {item.thingId.slice(-6)}</small>
        <ChevronRight size={20} />
      </button>)}
    </section>)}
  </>
}
