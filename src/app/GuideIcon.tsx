// A 20-unit grid for the navigation and 32 units for the title block.
// Each moving part sits inside the same bounds at both ends of its travel.
const symbols = {
  book: <>
    <path d="M10 5 2 3v12l8 2 8-2V3l-8 2v12" />
    <path className="guide-detail" d="m4.5 7 3 .75m-3 2.25 3 .75M12.5 7.75l3-.75m-3 3.75 3-.75" />
  </>,
  files: <>
    <path d="M2 16V4h6l2 2h7v3" />
    <path className="guide-detail" d="m2 16 2-7h14.5l-2 7Z" />
  </>,
  home: <>
    <path d="m1.5 10 8.5-8 8.5 8M4 8v9h12V8" />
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
    <path className="guide-shade" d="m16 16 11-6v12l-11 6Z" />
    <path className="guide-section" d="m5 10 11-6 11 6-11 6Z" />
    <path d="M5 10v12l11 6 11-6V10M16 16v12" />
    <path className="guide-detail" d="m5 10 11-6 11 6-11 6Z" />
  </>,
  storage: <>
    <path className="guide-detail" d="M9 16V4h10l4 4v8M19 4v5h4M12 12h6" />
    <path d="M9 11H7l-3 8v8h24v-8l-3-8h-2" />
    <path className="guide-shade" d="M4 19h8l2 2h4l2-2h8v8H4Z" />
  </>,
}

export function GuideIcon({ name }: { name: keyof typeof symbols }) {
  const footer = name === 'model' || name === 'storage'
  return (
    <svg className={`guide-icon guide-${name}`} viewBox={footer ? '0 0 32 32' : '0 0 20 20'}
      width={footer ? 32 : 20} height={footer ? 32 : 20}
      fill="none" stroke="currentColor" strokeWidth={footer ? 1.55 : 1.4} aria-hidden="true" focusable="false">
      {symbols[name]}
    </svg>
  )
}
