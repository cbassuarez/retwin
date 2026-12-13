import { t } from '../i18n'
import { webSales } from '../lib/appClip'
import { FieldLicense } from './FieldLicense'
import { fieldConfig } from './FieldLicenseClient'
export function FieldAccess() {
  // The app and the App Clip show no price or checkout, and their jobs are not gated.
  const sales = webSales()
  if (fieldConfig && sales) return <FieldLicense config={fieldConfig} />
  return (
    <div className="field-access">
      <p><strong>{t('Free preview.')}</strong> {t('All jobs are free right now. You can use retwin without an account or a card.')}</p>
      {sales && <details>
        <summary>{t('Proposed terms')}</summary>
        <p>{t('Your first full job would be free, including repeat visits and the report. Plan, print, practice, preview alignment, review checks and export files for free on every job.')}</p>
        <p><strong>{t('US$99 once per named field operator.')}</strong> {t('Run unlimited personal or commercial jobs across your devices. Keep version 1 permanently, including fixes and model updates. No subscription. Anyone preparing or reviewing plans can do so for free.')}</p>
        <p>{t('Activate before leaving for the site and work offline. Recover access by verified email if you change devices. We propose a full refund on direct purchases within 30 days.')}</p>
        <p>{t('Your files stay on your device unless you share them. A purchase gives us no right to train on your work. Verify scale, placement and critical dimensions with independent measurements on site.')}</p>
      </details>}
    </div>
  )
}
