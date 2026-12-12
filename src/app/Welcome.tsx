import { DesktopOpen, RecentProjects } from './DesktopOpen'
import { Mitre } from './Mitre'
import { FieldAccess } from './FieldAccess'
import { lazy, Suspense, useEffect, useState } from 'react'
import * as m from 'framer-motion/m'
import { GuideIcon } from './GuideIcon'
import { measure, regionalUnits, type Units } from '../lib/units'
import { type SessionThing } from '../lib/session'
import { ChevronRight } from './icons'
import { AboutGrid, HomeDrawing } from './SectionDrawing'
import { useStepMotion } from './motion'
import { documentPage, publicPages } from './publicPages'

import type { OnLayout } from './Setup'
const Setup = lazy(() => import('./Setup'))

export function Brand({ marketing = false, href = '#home' }: { marketing?: boolean; href?: string }) {
  return (
    <a href={href} className="app-brand" aria-label="retwin home">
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
        <span><strong>3D files</strong><span>GLB, glTF, OBJ or ZIP</span></span>
        <GuideIcon name="model" />
      </a>
      <a href={guide + '#files'}>
        <span><strong>Local storage</strong><span>Scans stay on this device.</span></span>
        <GuideIcon name="storage" />
      </a>
      <div className="phone-link desk-only">
        <div>
          <strong>Open on your phone</strong>
          <p>Scan to open retwin.app.<br />Send the plan file separately.</p>
        </div>
        <img width="99" height="99" src="./phone.svg" alt="QR code for https://retwin.app/" />
      </div>
    </footer>
  )
}

function About({ home, projectUnits }: { home: string; projectUnits?: Units }) {
  const [units, setUnits] = useState<Units>()
  useEffect(() => setUnits(projectUnits ?? regionalUnits()), [projectUnits])
  const pageMotion = useStepMotion(0, true)
  return (
    <m.article className="about-copy" {...pageMotion}>
      <h1>About retwin</h1>
      <p className="lead">A digital twin shows you a space. Tape on the floor lets you walk through it at full size.</p>
      <section id="scan">
        <h2>From a scan to a room</h2>
        <div>
          <p>
            Open a GLB, glTF, OBJ or a ZIP containing one GLB. Use metres with Y up. Retwin finds the floor and proposes an orientation from the geometry.
          </p>
          <p>
            Local models rank walls and possible circular references. Retwin fits the actual dimensions and preserves file scale.
            Check the direction and section against your drawing. Use a known dimension only for the exact same edge.
          </p>
          <p>
            Choose Place in room to preview the fit on a supported phone. Mark two points on the floor and use the distances
            to locate each corner with a tape measure. For repeat visits, open Advanced to survey printed floor tags.
          </p>
        </div>
      </section>
      <section id="field">
        <h2>Plan here, tape on site</h2>
        <div>
          <p>
            Use Plan on a computer for large scans, tape lines and tag sheets. In Save, select Send plan. Transfer the file to
            your phone. Select Import session. Use Return field report to bring measurements back.
          </p>
          <p>
            For a shared wall reference, print the start tags at actual size. Measure the tags and the height of the key centre. Use Field on your phone. Keep the
            key and a start tag in view. Walk slowly around the key. Pause at each step to calibrate the camera.
          </p>
          <p>
            The browser uses the camera and optional motion sensors. It does not read the built-in LiDAR on an iPhone. Free mode can
            use a separate depth sensor through a bridge.
          </p>
        </div>
      </section>
      <section id="checks">
        <h2>What the colours mean</h2>
        <div>
          <p>
            The 95% error estimates how far the line can be from its calculated position. It cannot tell you if the original scan is
            distorted.
          </p>
          <ul className="grade-key">
            <li>Green · within tolerance</li>
            <li>Yellow · near the limit</li>
            <li>Red · outside tolerance</li>
          </ul>
          <p>Use the solid line as your reference. Check the tape side in Lines. If the line is grey, wait for a stable view.</p>
          <p>
            Measure at least five points against independent marks. Check that at least 90% fall inside their original estimates. Check
            every green point against the tighter of your tolerance and {units ? measure(.00635, units) : '6.35 mm (¼ in)'}.
          </p>
        </div>
      </section>
      <section id="files">
        <h2>Files and access</h2>
        <div>
          <p>
            Your sessions and scans stay in this browser. Open the app online before you go offline. Export a backup after each job.
            Keep your original scan files separately.
          </p>
          <FieldAccess />
        </div>
      </section>
      <Mitre href={home}>
        Back to retwin <ChevronRight className="advance" />
      </Mitre>
    </m.article>
  )
}

export function Welcome({
  page, ready, sessions, onOpen,
  recent,
  onNew,
  onResume,
  onImport,
  onLayout,
}: {
  page: string
  ready:boolean
  sessions: SessionThing[]
  onOpen:(s:SessionThing)=>void
  recent?: SessionThing
  onNew: (id: string) => void
  onLayout: OnLayout
  onResume: () => void
  onImport: (s: SessionThing) => Promise<void>
}) {
  useEffect(() => {
    if (page === 'home' || page === 'about') document.title = publicPages[page].title
    // The target may have just mounted when viewing the guide in a session.
    const section = page === 'about' && document.getElementById(location.hash.slice(1))
    if (section) section.scrollIntoView()
    else window.scrollTo(0, 0)
  }, [page])
  const start = page === 'start'
  const about = page === 'about'
  // Keep the active project in memory while reading the guide. Fresh
  // visits have ordinary document links, including without JavaScript.
  const inPlanner = start || (!!recent && documentPage() === 'home')
  const homeHref = inPlanner ? '#home' : './'
  const guide = inPlanner ? '' : './about.html'
  return (
    <div className={start ? 'welcome' : about ? 'welcome welcome-marketing' : 'welcome welcome-marketing welcome-home'}>
      {about && <AboutGrid />}
      <header>
        <Brand marketing={!start} href={homeHref} />
        {!start && <span className="dimension" aria-hidden />}
        {about || start ? (
          <nav aria-label="Main">
            <a href={homeHref}><GuideIcon name="home" />Home</a>
            {recent && (inPlanner
              ? <button onClick={onResume}><GuideIcon name="resume" />Resume session</button>
              : <a href="./#work"><GuideIcon name="resume" />Resume session</a>)}
            {!recent && !start && <a href="./#start"><GuideIcon name="layout" />New layout</a>}
          </nav>
        ) : (
          <nav aria-label="Main">
            <a href={guide || '#about'}><GuideIcon name="book" />How it works</a>
            <a className="desk-only" href={guide + '#files'}><GuideIcon name="files" />Files &amp; access</a>
          </nav>
        )}
      </header>
      <main>
        {about ? (
          <About projectUnits={recent?.attributes.units} home={homeHref} />
        ) : start ? (
          <Suspense fallback={<p className="lead">Opening setup…</p>}>
            <Setup onNew={onNew} onLayout={onLayout} />
          </Suspense>
        ) : (
          <div className="launch-grid">
            <div className="launch-text">
              <h1>Tape your 3D files <br />in physical space <br />using <span>retwin</span></h1>
              <p className="lead">Turn a 3D scan into a full-scale tape plan. Use your phone to preview the fit and mark it on the floor.</p>
              <noscript>Enable JavaScript to open the planner or import a session. <a className="underline" href="./about.html">Read the guide</a>.</noscript>
              <div className="launch-actions">
                {recent ? (
                  <Mitre onClick={onResume}>
                    {recent.attributes.handoff?.kind === 'report' ? 'Review report' : 'Resume layout'} <ChevronRight className="advance" />
                  </Mitre>
                ) : (
                  <Mitre href="#start">
                    <span className="phone-only">Start a layout</span>
                    <span className="desk-only">Open planner</span>
                    <ChevronRight className="advance" />
                  </Mitre>
                )}
                <DesktopOpen onImport={onImport} ready={ready} />
              </div>
              {recent && <p className="recent-layout">{recent.attributes.name} · <a href="#start">New layout</a></p>}
              {sessions.length>1 && <RecentProjects sessions={sessions} onOpen={onOpen} />}
            </div>
            <HomeDrawing />
          </div>
        )}
      </main>
      {!start && !about && <TitleBlock guide={guide} />}
    </div>
  )
}
