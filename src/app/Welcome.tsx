import { DesktopOpen, RecentProjects } from './DesktopOpen'
import { LanguageMenu } from './LanguageMenu'
import { BookOpen, Newspaper } from 'lucide-react'
import { readingFiles } from './reading/paths'
import { InstallAction } from './InstallAction'
import { InstalledLayouts } from './InstalledLayouts'
import { useStandalone } from './install'
import { Mitre } from './Mitre'
import { useBrowserLayoutEffect } from './motion'
import { About } from './About'
import { lazy, Suspense, useEffect, useState, type MouseEvent } from 'react'
import { GuideIcon } from './GuideIcon'
import { type SessionThing } from '../lib/session'
import { AboutGrid, HomeDrawing } from './SectionDrawing'
import { documentPage, localizePage } from './publicPages'
import { languageQuery, locale, t } from '../i18n'

import type { OnLayout } from './Setup'
const Setup = lazy(() => import('./Setup'))
const ModelPicker = lazy(() => import('./ModelPicker'))

export function Brand({ marketing = false, href = '#home' }: { marketing?: boolean; href?: string }) {
  return (
    <a href={href} className="app-brand" aria-label={t('retwin home')}>
      {marketing
        ? <img src="./retwin.svg" width="116" height="27" alt="" />
        : <img src="./icon.svg" width="28" height="28" alt="" />}
    </a>
  )
}

function TitleBlock({ guide }: { guide: string }) {
  return (
    <footer>
      <a href={guide + '#scan'}>
        <span><strong>{t('3D files')}</strong><span>{t('GLB, glTF, OBJ or ZIP')}</span></span>
        <GuideIcon name="model" />
      </a>
      <a href={guide + '#files'}>
        <span><strong>{t('Local storage')}</strong><span>{t('Scans stay on this device.')}</span></span>
        <GuideIcon name="storage" />
      </a>
      <div className="phone-link desk-only">
        <div>
          <strong>{t('Open on your phone')}</strong>
          <p>{t('Scan to open retwin.app.')}</p>
        </div>
        <img width="99" height="99" src="./phone.svg" alt={t('QR code for https://retwin.app/')} />
      </div>
    </footer>
  )
}

function ReadingLinks({ query }: { query:string }) {
  return <div className="reading-links">
    <a href={'./' + readingFiles.howTo + query}><BookOpen size={17} aria-hidden />{t('How to use retwin')}</a>
    <a href={'./' + readingFiles.blog + query}><Newspaper size={17} aria-hidden />{t('Blog')}</a>
    <a lang="en" href="./privacy.html">Privacy</a>
    <a lang="en" href="./terms.html">Terms</a>
  </div>
}

export function Welcome({
  page, ready, sessions, onOpen, onAccount,
  storageError,
  recent,
  onNew,
  onResume,
  onImport,
  onLayout,
  onModel,
}: {
  page: string
  ready:boolean
  onAccount?: () => void
  storageError?: string | null
  sessions: SessionThing[]
  onOpen:(s:SessionThing)=>void
  recent?: SessionThing
  onNew: (id: string) => void
  onLayout: OnLayout
  onResume: () => void
  onImport: (s: SessionThing) => Promise<void>
  /** Opens a saved layout at its tape picker. */
  onModel: (s: SessionThing) => void
}) {
  const language = locale()
  const [first, second, last] = t('Tape your 3D files\nin physical space\nusing').split('\n')
  useEffect(() => {
    localizePage(page === 'about' ? 'about' : 'home')
  }, [page, language])
  useBrowserLayoutEffect(() => {
    // The target may have just mounted when viewing the guide in a session.
    const section = page === 'about' && document.getElementById(location.hash.slice(1))
    if (section) section.scrollIntoView()
    else window.scrollTo(0, 0)
  }, [page])
  const account = ready && onAccount && <button className="account-action" type="button"
    aria-label={t('Account')} title={t('Account')} onClick={onAccount}>
    <GuideIcon name="account" /><span>{t('Account')}</span>
  </button>
  const [models, showModels] = useState(false)
  const start = page === 'start'
  const about = page === 'about'
  const standalone = useStandalone()
  const installed = standalone && !start && !about
  // Keep the active project in memory while reading the guide. Fresh
  // visits have ordinary document links, including without JavaScript.
  const inPlanner = start || ((standalone || !!recent) && documentPage() === 'home')
  // Carry an explicitly shared language into the other public document.
  const query = languageQuery()
  const homeHref = inPlanner ? '#home' : './' + query
  const guide = inPlanner ? '' : './about.html' + query
  const startHref = inPlanner ? '#start' : './' + query + '#start'
  return (
    <div className={start ? 'welcome' : about ? 'welcome welcome-marketing welcome-about'
      : installed ? 'welcome welcome-marketing installed-home' : 'welcome welcome-marketing welcome-home'}>
      {about && <AboutGrid />}
      <header>
        <Brand marketing={!start} href={homeHref} />
        {!start && <span className="dimension" aria-hidden />}
        {installed ? (
          <nav aria-label={t('Main')}>
            <a href="#about"><GuideIcon name="book" />{t('About')}</a>
            {account}
          </nav>
        ) : about || start ? (
          <nav aria-label={t('Main')}>
            <a href={homeHref}><GuideIcon name="home" />{t('Home')}</a>
            {recent && (inPlanner
              ? <button onClick={onResume}><GuideIcon name="resume" />{t('Resume session')}</button>
              : <a href={'./' + query + '#work'}><GuideIcon name="resume" />{t('Resume session')}</a>)}
            {!recent && !start && <a href={startHref}><GuideIcon name="layout" />{t('New layout')}</a>}
          </nav>
        ) : (
          <nav aria-label={t('Main')}>
            <DesktopOpen onImport={onImport} ready={ready} />
            <a className="desk-only" href={guide + '#files'}><GuideIcon name="files" />{t('Files & access')}</a>
            {account}
          </nav>
        )}
        <LanguageMenu />
      </header>
      <main>
        {!start && !about && storageError && <p className="callout" data-tone="bad" role="alert">{t(storageError)}</p>}
        {installed ? (
          <><InstalledLayouts {...{ ready, sessions, recent, onResume, onImport, onOpen }} /><ReadingLinks query={query} /></>
        ) : about ? (
          <><About home={homeHref} start={startHref} /><ReadingLinks query={query} /></>
        ) : start ? (
          <Suspense fallback={<p className="lead">{t('Opening setup…')}</p>}>
            <Setup onNew={onNew} onLayout={onLayout} />
          </Suspense>
        ) : (
          <div className="launch-grid">
            <div className="launch-text">
              <h1>{first} <br />{second} <br />{last} <span>retwin</span></h1>
              <p className="lead">{t('LiDAR-camera based AR allows you to take your digital twins and map them out in real life.')}</p>
              <noscript>{t('Enable JavaScript to open the planner or import a session.')} <a className="underline" href="./about.html">{t('Read the guide')}</a>.</noscript>
              <div className="launch-actions">
                {recent?.attributes.handoff?.kind === 'report' ? (
                  <Mitre onClick={onResume}>{t('Review report')}</Mitre>
                ) : (
                  // The model step, then tape, then the camera. With nothing saved there is
                  // nothing to choose, so the link opens setup. It also opens setup in a new tab.
                  <Mitre href="#start" onClick={(e: MouseEvent<HTMLAnchorElement>) => {
                    if (!recent || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                    e.preventDefault()
                    showModels(true)
                  }}>
                    {recent ? t('Resume layout') : t('Try retwin')}
                  </Mitre>
                )}
                <Mitre secondary href={guide || '#about'}><GuideIcon name="book" />{t('About')}</Mitre>
              </div>
              <ReadingLinks query={query} />
              {sessions.length>1 && <RecentProjects sessions={sessions} onOpen={onOpen} />}
              <InstallAction hasPlans={!!recent || !ready || !!storageError} />
            </div>
            <HomeDrawing />
            {models && <Suspense fallback={null}>
              <ModelPicker sessions={sessions} recent={recent} onClose={() => showModels(false)}
                onChoose={s => { showModels(false); onModel(s) }} />
            </Suspense>}
          </div>
        )}
      </main>
      {!start && !about && !installed && <TitleBlock guide={guide} />}
    </div>
  )
}
