// The footer shows the same curved wall twice, as a mesh and as a tape path.
const section = 'M7 21C8 8 48 20 49 7'
const sheet = 'M6 18 28 7h4l18 9-24 12Z'

const symbols = {
  account: <>
    <circle cx="10" cy="6" r="3.5" />
    <path className="guide-detail" d="M3 17.5v-1a4.5 4.5 0 0 1 4.5-4.5h5a4.5 4.5 0 0 1 4.5 4.5v1" />
  </>,
  book: <>
    <path d="M2 5.5 7.5 3l5 2.5L18 3v11.5L12.5 17l-5-2.5L2 17Z" />
    <path className="guide-detail" d="M7.5 3v11.5l5 2.5V5.5Z" />
  </>,
  files: <>
    <path className="guide-detail" d="M14 13v4.5H3.5v-12H8" />
    <path d="M7 2.5h6l4 4V14H7ZM13 3v4h4M9.5 10.5h5" />
  </>,
  home: <>
    <path d="M2 9.5 10 2l8 7.5M4 8v9h12V8" />
    <path className="guide-detail" d="M8 17v-6h4v6" />
  </>,
  layout: <>
    <path d="M9 17H3V3h14v6M8 3v5h4M3 12h4" />
    <path className="guide-detail" d="M14 10v8m-4-4h8" />
  </>,
  resume: <>
    <path d="M9 3H5L3 5v12h12l2-2v-2" />
    <path className="guide-detail" d="M8 12 17 3m-6 0h6v6" />
  </>,
  model: <>
    <path d="M7 37v7m42-21v7" strokeWidth="1" strokeDasharray="1.5 1.5" />
    <g transform="translate(0 23)" strokeWidth="3">
      <path d={section} opacity=".22" />
      <path className="guide-tape" d={section} pathLength="1" />
    </g>
    <g className="guide-detail">
      <path className="guide-tint" d={`${section}v18C48 38 8 26 7 39Z`} />
      <g strokeWidth="1">
        {[6, 12].map(y => <path key={y} transform={`translate(0 ${y})`} d={section} />)}
        <path d="M9 17.2v18m4-19.8v18m5.5-18.6v18M25 14v18m6-18v18m6.5-18.6v18M43 12.7v18m4-19.9v18" />
      </g>
    </g>
  </>,
  storage: <>
    <path className="guide-plans" d={sheet} transform="translate(0 16)" />
    <path className="guide-plans" d={sheet} transform="translate(0 8)" />
    <g className="guide-detail">
      <path className="guide-plans" d={sheet} />
      <path className="guide-tint" d={sheet} stroke="none" />
      <path strokeWidth="1.2" d="m21 21-6-3 14-7 12 6-14 7-2-1M22 14.5l6 3-3 1.5m6-3 4-2" />
    </g>
  </>,
}

export function GuideIcon({ name }: { name: keyof typeof symbols }) {
  const footer = name === 'model' || name === 'storage'
  return (
    <svg className={`guide-icon guide-${name}`} viewBox={footer ? '0 0 56 48' : '0 0 20 20'}
      width={footer ? 56 : 20} height={footer ? 48 : 20}
      fill="none" stroke="currentColor" strokeWidth={footer ? 1.6 : 1.4} aria-hidden="true" focusable="false">
      {symbols[name]}
    </svg>
  )
}
