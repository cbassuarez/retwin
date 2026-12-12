import { t } from '../i18n'
import { useMemo, useState } from 'react'
import type { SessionThing } from '../lib/session'
import { trainingFile, trainingPreview, type TrainingInput } from '../lib/trainingRecord'
import { downloadFile } from '../lib/transfer'
import { Button, Field } from './ui'
import '../styles/training-record.css'

function Review({ session, input, text }: { session: SessionThing; input: TrainingInput; text: string }) {
  const [authorized, authorize] = useState(false)
  const [reviewed, review] = useState(false)
  const [independent, attest] = useState(false)
  const [allowTraining, permit] = useState(false)
  const [message, report] = useState('')
  const measured = input.outcome === 'survey' || input.outcome === 'independent-mark'
  function save() {
    try {
      const file = trainingFile(session, input, { authorized, independent, allowTraining, reviewedText: reviewed ? text : '' })
      downloadFile(file)
      report('Check Downloads. Retwin has sent nothing.')
      authorize(false)
      review(false)
      attest(false)
      permit(false)
    } catch {
      report('Could not save this example. Review the checks and browser settings.')
    }
  }
  return <>
    <p className="hint">{measured
      ? t('Includes all current checks, grouped by location. Earlier setups are excluded.')
      : t('This records your report only. It includes no measurements.')}</p>
    <pre tabIndex={0} aria-label={t('Exact training file contents')}>{text}</pre>
    {measured && <label><input type="checkbox" checked={independent} onChange={e => attest(e.target.checked)} />
      {t('Every reference mark was established before seeing the prediction and kept out of alignment.')}</label>}
    <label><input type="checkbox" checked={authorized} onChange={e => authorize(e.target.checked)} />
      {t('I have permission to use these site and camera group codes and results.')}</label>
    <label><input type="checkbox" checked={reviewed} onChange={e => review(e.target.checked)} />
      {t('I reviewed this file for private information.')}</label>
    <label><input type="checkbox" checked={allowTraining} onChange={e => permit(e.target.checked)} />
      {t('I allow this example to be used for Retwin field error training and evaluation if I share it.')}</label>
    <Button block disabled={!authorized || !reviewed || !allowTraining || (measured && !independent)} onClick={save}>
      {t('Download training example')}
    </Button>
    <p role="status" className="hint">{t(message)}</p>
  </>
}

function TrainingForm({ session }: { session: SessionThing }) {
  const [site, setSite] = useState('')
  const [cameraFamily, setCamera] = useState('')
  const [outcome, setOutcome] = useState<TrainingInput['outcome']>('')
  const input = useMemo(() => ({ site, cameraFamily, outcome }), [site, cameraFamily, outcome])
  const preview = useMemo(() => {
    try { return { text: trainingPreview(session, input) } }
    catch (error) { return { error: (error as Error).message } }
  }, [session, input])
  return <div className="training-form">
    <p className="hint">{t('Save a separate local example. Nothing is uploaded. Group codes can link visits. Leave out names, addresses and serial numbers.')}</p>
    <p className="hint">{t('Use study codes with eight digits or letters A–F. Reuse each code for the same site or camera family.')}</p>
    <Field label={t('Site code')}><input autoComplete="off" spellCheck={false} className="field-input" maxLength={8} value={site} onChange={e => setSite(e.target.value)} /></Field>
    <Field label={t('Camera family code')}><input autoComplete="off" spellCheck={false} className="field-input" maxLength={8} value={cameraFamily} onChange={e => setCamera(e.target.value)} /></Field>
    <Field label={t('Field outcome')}>
      <select className="field-input" value={outcome} onChange={e => setOutcome(e.target.value as TrainingInput['outcome'])}>
        <option value="">{t('Choose an outcome')}</option>
        <option value="survey">{t('Checked against a survey')}</option>
        <option value="independent-mark">{t('Checked against independent marks')}</option>
        <option value="abstained">{t('No placement proposed')}</option>
        <option value="failed">{t('Placement failed')}</option>
      </select>
    </Field>
    {preview.text ? <Review key={preview.text} session={session} input={input} text={preview.text} /> :
      outcome && <p role="status" className="hint">{t(preview.error ?? '')}</p>}
  </div>
}

export function TrainingRecord({ session }: { session: SessionThing }) {
  const [open, setOpen] = useState(false)
  return <details className="training-record" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t('Optional training example')}</summary>
    {open && <TrainingForm key={session.thingId} session={session} />}
  </details>
}
