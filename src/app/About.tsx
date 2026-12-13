import { t } from '../i18n'
import { ArrowDown, ArrowRight, Download } from 'lucide-react'
import { exampleRoomObj } from '../lib/exampleRoom'
import { commands } from './aboutCommands'
import { RoomKey } from './RoomKey'
import { AboutDrawing } from './AboutDrawing'
import { FieldAccess } from './FieldAccess'
import { Mitre } from './Mitre'
import { RoomComparison } from './RoomComparison'
import { StepSketch } from './StepSketch'

const obj = 'data:text/plain;charset=utf-8,' + encodeURIComponent(exampleRoomObj())

function Checks() {
  return (
    <section id="checks" className="about-band about-checks">
      <div className="check-copy">
        <h2>{t('Can I trust it for a job?')}</h2>
        <p className="intro">{t('Use the tape to judge fit and movement. Before you cut, drill or order materials, verify every critical dimension on site.')}</p>
        <p>{t('A wall can measure exactly 4\u00a0m and still be in the wrong place. An AR preview on a supported phone helps you choose a spot. It has no accuracy grade.')}</p>
        <p>{t('Make separate reference marks from your drawing. Check both ends and a long diagonal with a tape measure. If the marks disagree, stop. Check the file scale and the position of the plan.')}</p>
        <details>
          <summary>{t('What do the camera colors mean?')}</summary>
          <p>{t('With printed tags, the camera estimates alignment at each point. The 95% error describes that estimate. The camera cannot detect a distorted file or tell where you put the tape.')}</p>
          <ul className="camera-key">
            <li>{t('Green means the estimate is within tolerance.')}</li>
            <li>{t('Yellow means it is near the limit.')}</li>
            <li>{t('Red means it exceeds the limit.')}</li>
            <li>{t('Gray means the point has no grade yet.')}</li>
          </ul>
          <p>{t('Check at least five distinct locations. Cover every guide and both ends of the plan. Include a green point from a calibrated camera. If the plan has floor lines, check five points on the floor, including the green point.')}</p>
          <p>{t('At least 90% of locations must fall within their original estimates.')}</p>
          <p>{t('Every measured error must meet the tightest of the original limit, the current limit and 6.35 mm (¼ in). A pass covers only the points you checked.')}</p>
        </details>
      </div>
      <RoomComparison />
    </section>
  )
}

function Steps() {
  return (
    <div className="about-steps">
      <div>
        <section id="scan">
          <h2>{t('From file to floor')}</h2>
          <p>{t('Open a GLB, glTF or OBJ with its companion files. You can also use a ZIP with one GLB. Use meters with the Y axis up.')}</p>
          <p>{commands('Using a phone scan? Open {check} to compare three distances with the original room. A diagonal can reveal a stretch that one wall misses.', {check:'Check scan dimensions'})}</p>
          <a className="about-link" href={obj} download="Example room.obj"><Download size={17} aria-hidden />{t('Example room (.obj)')}</a>
        </section>
        <section id="field">
          <h2>{t('Place it as you scan')}</h2>
          <p>{commands('On a supported phone, pick your tape and choose {camera}. Point the camera at a clear, level floor. Drag or turn the model to snap it to the grid or a wall.', { camera: 'Open camera' })}</p>
          <p>{t('Tap the roll in the camera view to change tape, even after you lock the model in place.')} {t('Follow the highlighted lines with your tape. Check the corners against your own marks. You can also measure by hand or use printed tags.')}</p>
        </section>
      </div>
      <StepSketch />
    </div>
  )
}

export function About({ home, start }: { home: string; start: string }) {
  return (
    <article className="about-copy">
      <div className="about-hero">
        <div className="about-opening">
          <p className="about-label num">{t('About retwin')}</p>
          <h1>{t('Walk the room')} <span>{t('at full scale.')}</span></h1>
          <p className="lead">{t('Retwin turns a 3D file into a plan you can tape on the floor. Pull out a chair. Take a cart around the corner. See how much room you really have.')}</p>
          <div className="about-links">
            <Mitre href="#checks" endIcon={<ArrowDown aria-hidden />}>{t('What to check')}</Mitre>
            <a className="about-link" href="#scan">{t('From file to floor')} <ArrowDown size={17} aria-hidden /></a>
            <a className="about-link" href="#faq">{t('FAQ')} <ArrowDown size={17} aria-hidden /></a>
          </div>
        </div>
        <AboutDrawing />
      </div>
      <Checks />
      <Steps />
      <section id="files" className="about-band about-files">
        <div>
          <h2>{t('Files and access')}</h2>
          <p className="intro">{t('Retwin processes your scan on your device and saves your work in this browser.')}</p>
          <FieldAccess />
        </div>
        <div className="file-tips">
          <h3>{t('Take a plan to your phone')}</h3>
          <p>{commands('Choose {send} on your computer and scan the code with your phone. Check that the codes on both screens match, then choose {layout}. If the plan is too large, transfer the plan file and choose {open} on your phone. The original scan stays on this device.', { send: 'Send to phone', layout: 'Open layout', open: 'Import session' })}</p>
          <h3>{t('Work offline')}</h3>
          <p>{commands('Open the site and your plan online first. Test them offline before you leave. A paper copy is a Pro tool. In the workspace, turn on {settings} → {advanced} → {tools}, then open {drawing} and choose {sheet}. Use {report} to review measurements on your computer. The original plan stays separate.', { settings: 'Settings', advanced: 'Advanced', tools: 'Floor plan tools', drawing: 'Floor plan', sheet: 'Field sheet', report: 'Return field report' })}</p>
          <h3>{t('Keep a copy')}</h3>
          <p>{t('If you clear browser storage, you can lose your work. Export a backup after each job. Keep the original 3D files separately. Share plans and reports only with the people who need them.')}</p>
        </div>
      </section>
      <RoomKey />
      <div className="about-close">
        <div>
          <h2>{t('Try a sample layout.')}</h2>
          <noscript>{t('Enable JavaScript to use the planner. You can download the example file above.')}</noscript>
          <p>{commands('Choose {example} to place a sample splat on the grid and tape its outline. For the five-wall room in the drawing, download the OBJ above.', { example: 'Try an example' })}</p>
        </div>
        <div className="about-links">
          <Mitre href={start}>{t('Open planner')}</Mitre>
          <a className="about-link" href={home}>{t('Back to retwin')} <ArrowRight size={17} aria-hidden /></a>
        </div>
      </div>
    </article>
  )
}
