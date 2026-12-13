import { useState } from 'react'
import { decimalInput, locale, t } from '../../i18n'
import { say } from './content'
import type { Line } from './types'

const heading: Line = ['Compare your measurements','Eigene Maße vergleichen','Comparer vos mesures','実測値と比較する','Compara tus medidas','Compare suas medidas','Confronta le tue misure','与你的测量结果比较','내가 잰 치수와 비교하기']
const explanation: Line = [
  'Use the same unit in all six boxes. A positive percentage means the scan is longer. Matching lengths alone cannot confirm placement.',
  'Verwenden Sie überall dieselbe Einheit. Ein positiver Wert bedeutet, dass die Strecke im Scan länger ist. Übereinstimmende Längen allein bestätigen die Position nicht.',
  'Gardez la même unité dans les six cases. Un pourcentage positif indique une distance plus longue sur le scan. Des longueurs identiques ne suffisent pas à confirmer la position.',
  '6つの欄で同じ単位を使います。プラスの値はスキャンのほうが長いことを示します。長さの一致だけでは位置を確認できません。',
  'Usa la misma unidad en las seis casillas. Un porcentaje positivo indica que el escaneo mide más. Que coincidan las longitudes no confirma la posición.',
  'Use a mesma unidade nos seis campos. Uma porcentagem positiva indica que a medida na digitalização é maior. Medidas iguais por si só não confirmam a posição.',
  'Usa la stessa unità in tutte e sei le caselle. Una percentuale positiva indica che la scansione è più lunga. Lunghezze che coincidono non bastano a confermare il posizionamento.',
  '六个框中请使用相同的单位。百分比为正，表示扫描中的长度更长。仅凭长度吻合无法确认放置是否正确。',
  '여섯 칸 모두 같은 단위를 쓰세요. 백분율이 양수이면 스캔 쪽이 더 깁니다. 길이가 맞는다고 배치가 확인되는 것은 아닙니다.',
]
const numbers: Line = ['Use positive numbers without units or thousands separators.',
  'Geben Sie positive Zahlen ohne Einheiten oder Tausendertrennzeichen ein.',
  'Entrez des nombres positifs sans unité ni séparateur de milliers.',
  '単位や桁区切りを付けず、正の数を入力してください。',
  'Ingresa números positivos sin unidades ni separadores de miles.',
  'Digite números positivos sem unidades nem separadores de milhar.',
  'Usa numeri positivi senza unità né separatori delle migliaia.',
  '请输入正数，不要带单位或千位分隔符。',
  '단위나 천 단위 구분 기호 없이 양수를 입력하세요.']

const spans = ['A–B','A–C','B–C']

// Ratios only. No assumed room units, inferred transforms or placement verdict.
// Keep the reader's entries out of URLs, app storage and planner state.
export function ScanComparison() {
  const [values, setValues] = useState<string[]>(Array(6).fill(''))
  const cols = [t('Measured'),t('Scan')]
  const parsed = values.map(raw => {
    const n = decimalInput(raw.trim())
    return /^\d*\.?\d+$/.test(n) && +n > 0 && Number.isFinite(+n) ? +n : null
  })
  const invalid = (i:number) => !!values[i].trim() && parsed[i] === null
  const impossible = cols.some((_,i) => {
    const a = parsed[i], b = parsed[i+2], c = parsed[i+4]
    return a && b && c && Math.min(a+b-c,a+c-b,b+c-a) <= 0
  })
  const pct = new Intl.NumberFormat(locale(), {style:'percent', maximumSignificantDigits:3, signDisplay:'exceptZero'})
  const error = values.some((_,i) => invalid(i)) ? say(numbers) :
    impossible ? t('The three measurements cannot form a triangle. Check the numbers and corners.') : ''
  return <div className="reading-compare needs-script">
    <h3>{say(heading)}</h3>
    <p>{say(explanation)}</p>
    <table aria-label={say(heading)}>
      <thead><tr><th />{cols.map(label => <th scope="col" key={label}>{label}</th>)}<th scope="col">{t('Difference')}</th></tr></thead>
      <tbody>{spans.map((span,row) => {
        const measured = parsed[2*row], scan = parsed[2*row+1]
        const diff = measured && scan ? (scan - measured) / measured : NaN
        return <tr key={span}>
          <th scope="row">{span}</th>
          {cols.map((label,col) => {
            const i = 2*row+col
            return <td key={col}><input aria-label={span + ' ' + label} inputMode="decimal" autoComplete="off"
              value={values[i]} aria-invalid={invalid(i)} maxLength={14}
              onChange={e => setValues(values.map((v,j) => j === i ? e.currentTarget.value : v))} /></td>
          })}
          <td><output>{!error && Number.isFinite(diff) ? pct.format(diff) : '—'}</output></td>
        </tr>
      })}</tbody>
    </table>
    {error && <p role="alert">{error}</p>}
    <button type="button" onClick={() => setValues(Array(6).fill(''))}>{t('Clear measurements')}</button>
  </div>
}
