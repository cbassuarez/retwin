import { Fragment, useState } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { t } from '../i18n'
import { commands } from './aboutCommands'
import { RoomKeyDrawing } from './AboutDrawing'

const number = (n: number) => String(n).padStart(2, '0')

// Leader coordinates refer to the static drawing in the 500 × 442 room key.
function questions() {
  return [
    {
      id: 'example', tag: t('Example'), side: 'left', top: '14%', path: 'M49 62V128L111 168', x: 111, y: 168,
      title: t('Can I try it without a scan?'),
      answer: commands('Yes. Choose {example} in the planner. On your phone, pick a roll of tape first. Place the sample on the floor grid and follow its outline with the tape.', { example: 'Try an example' }),
    },
    {
      id: 'files', tag: t('Files'), side: 'left', top: '46%', path: 'M43 203H105L150 221', x: 150, y: 221,
      title: t('Which 3D files can I open?'),
      answer: <>{t('Open a GLB, glTF or OBJ with its companion files. You can also use a ZIP with one GLB. Use meters with the Y axis up.')} {t('Preview point clouds and splats in PLY or SPLAT files.')}</>,
    },
    {
      id: 'scale', tag: t('Scale'), side: 'right', top: '9.5%', path: 'M448 42H415L364 126', x: 364, y: 126,
      title: t('How do I check the scale?'),
      answer: commands('Measure two walls and a long diagonal in the room. Enter all three in {check}. The diagonal can reveal a stretch that one wall misses.', { check: 'Check scan dimensions' }),
    },
    {
      id: 'tape', tag: t('Tape'), side: 'right', top: '92%', path: 'M452 407H349L274 338', x: 274, y: 338,
      title: t('Which edge of the tape do I follow?'),
      answer: t('Select a line in the twin and choose which side to tape. Keep the selected edge of the tape on the line as you unroll. You can switch rolls in the camera view.'),
    },
    {
      id: 'phone', tag: t('Phone'), side: 'right', top: '56%', path: 'M450 248H401L362 219', x: 362, y: 219,
      title: t('How do I move a plan to my phone?'),
      answer: commands('Choose {send} on your computer and scan the code with your phone. Check that the codes on both screens match, then choose {layout}. For large plans, transfer the file and choose {open}.', { send: 'Send to phone', layout: 'Open layout', open: 'Import session' }),
    },
    {
      id: 'offline', tag: t('Offline'), side: 'left', top: '86%', path: 'M40 380H114L183 291', x: 183, y: 291,
      title: t('Can I work without a signal?'),
      answer: t('Yes. Open Retwin and the plan on the device while you’re online. Before heading to the site, turn on airplane mode and make sure you can reopen the layout.'),
    },
  ]
}

export function RoomKey() {
  const items = questions()
  const [{ selected, announce }, select] = useState({ selected: 2, announce: false })
  const next = (selected + 1) % items.length
  const previous = (selected + items.length - 1) % items.length

  return (
    <section id="faq" className="room-key" aria-labelledby="faq-title">
      <div className="faq-mast">
        <img src="./retwin.svg" width="104" height="24" alt="" />
        <span className="dimension" aria-hidden />
        <h2 id="faq-title">{t('Frequently asked questions')}</h2>
      </div>
      <div className="faq-spread" role="group" aria-labelledby="faq-title">
        <div className="faq-map"><RoomKeyDrawing /></div>
        {/* Native radios keep the whole key available in the prerendered page without JS. */}
        {items.map((item, i) => {
          const id = 'faq-' + item.id
          const index = number(i + 1)
          return (
            <Fragment key={item.id}>
              <input id={id} type="radio" name="faq-topic" className="faq-select sr-only"
                checked={selected === i} onChange={() => select({ selected: i, announce: false })}
                aria-label={item.tag + ' · ' + item.title} aria-describedby={id + '-answer'} />
              <div className="faq-spot">
                <svg className="faq-leader" viewBox="0 0 500 442" preserveAspectRatio="none" aria-hidden="true">
                  <path d={item.path} pathLength="1" fill="none" />
                  <circle cx={item.x} cy={item.y} r="5" />
                </svg>
                <label htmlFor={id} style={{ [item.side]: 0, top: item.top }}>
                  <span><span className="num" aria-hidden>{index}</span>{item.tag}</span>
                </label>
              </div>
              <div className="faq-answer">
                <div className="about-label num">{t('Question {number} / {total}', { number: index, total: number(items.length) })}</div>
                <h3>{item.title}</h3>
                <p id={id + '-answer'}>{item.answer}</p>
              </div>
            </Fragment>
          )
        })}
        <div className="faq-pager needs-script">
          <button type="button" aria-label={t('Previous question')} onClick={() => select({ selected: previous, announce: true })}>
            <ArrowLeft size={19} aria-hidden />
          </button>
          <button type="button" onClick={() => select({ selected: next, announce: true })}>
            {t('Next')} · {items[next].tag} <ArrowRight size={19} aria-hidden />
          </button>
          {/* A radio already describes its answer. Only the pager leaves focus elsewhere. */}
          <span className="sr-only" aria-live="polite" aria-atomic="true">
            {announce && <>{items[selected].title} {items[selected].answer}</>}
          </span>
        </div>
      </div>
    </section>
  )
}
