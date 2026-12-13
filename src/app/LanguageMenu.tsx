import { ArrowLeft, Check, ChevronDown, ChevronRight, Globe2, MonitorSmartphone } from 'lucide-react'
import { useCallback, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { type launch, markets } from '../i18n/core'
import { languagePreference, setLanguage, subscribeLanguage, t } from '../i18n'

type Language = 'en' | typeof launch[number]
type Region = typeof markets[Language][number]

const names = {
  de: 'Deutsch', en: 'English', es: 'Español', fr: 'Français', it: 'Italiano',
  ja: '日本語', ko: '한국어', pt: 'Português', 'zh-Hans': '简体中文',
} satisfies Record<Language, string>
const languages = Object.keys(names) as Language[]
const regions: Record<Region, string> = {
  'en-US': 'United States', 'en-GB': 'United Kingdom', 'en-AU': 'Australia',
  'en-CA': 'Canada', 'en-IE': 'Ireland', 'en-NZ': 'New Zealand',
  'de-DE': 'Deutschland', 'de-AT': 'Österreich', 'de-CH': 'Schweiz',
  'es-ES': 'España', 'es-US': 'EE. UU.', 'es-MX': 'México', 'es-419': 'Latinoamérica',
  'fr-FR': 'France', 'fr-CA': 'Canada', 'fr-BE': 'Belgique', 'fr-CH': 'Suisse',
  'it-IT': 'Italia', 'it-CH': 'Svizzera', 'ja-JP': '日本', 'ko-KR': '대한민국', 'pt-BR': 'Brasil',
  'zh-Hans-CN': '中国大陆', 'zh-Hans-SG': '新加坡',
}

function shortRegion(tag: Region) {
  if (tag === 'en-GB') return 'UK'
  if (tag === 'es-419') return 'LatAm'
  return tag.slice(tag.lastIndexOf('-') + 1)
}

// zh-Hans-CN belongs to zh-Hans, not zh.
const languageOf = (tag: Region) => languages.find(code => (markets[code] as readonly string[]).includes(tag)) ?? 'en'

export function LanguageMenu() {
  const preference = useSyncExternalStore(subscribeLanguage, languagePreference, languagePreference)
  const tag = preference.tag as Region
  const language = languageOf(tag)
  const [open, show] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const dismiss = useCallback(() => show(false), [])
  const label = t('Language')
  return <>
    <button ref={trigger} type="button" className="language-menu" title={label}
      aria-label={[label, names[language], regions[tag]].join(', ')}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => show(!open)}
      onKeyDown={e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          show(true)
        }
      }}>
      <Globe2 size={17} aria-hidden /><span>{names[language]}</span><ChevronDown size={15} aria-hidden />
    </button>
    {open && trigger.current && createPortal(
      <LanguageChoices id={id} anchor={trigger.current} current={tag} language={language} automatic={preference.source === 'device'} dismiss={dismiss} />,
      document.body,
    )}
  </>
}

// Keep the popover clear of the clipped canvas and the animated page container.
function LanguageChoices({ id, anchor, current, language, automatic, dismiss }: {
  id: string; anchor: HTMLButtonElement; current: Region; language: Language; automatic:boolean; dismiss: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const [group, drill] = useState<Language>()
  const last = useRef(language)

  useLayoutEffect(() => {
    const menu = panel.current!
    function position() {
      const box = anchor.getBoundingClientRect()
      const width = document.documentElement.clientWidth
      const height = window.innerHeight
      if (box.bottom < 0 || box.top > height) { dismiss(); return }
      const below = height - box.bottom >= box.top
      const space = below ? height - box.bottom : box.top
      menu.style.maxHeight = Math.max(0, space - 12) + 'px'
      menu.style.left = Math.max(8, Math.min(box.right - menu.offsetWidth, width - menu.offsetWidth - 8)) + 'px'
      menu.style.top = (below ? box.bottom + 4 : box.top - menu.offsetHeight - 4) + 'px'
    }
    function outside(e: Event) {
      if (e.target instanceof Node && !menu.contains(e.target) && !anchor.contains(e.target)) dismiss()
    }
    position()
    const target = group ? '[data-locale="' + current + '"]' : '[data-language="' + last.current + '"]'
    const focus = menu.querySelector<HTMLButtonElement>(target) ?? menu.querySelector<HTMLButtonElement>('[data-locale]')
    focus?.focus({ preventScroll: true })
    focus?.scrollIntoView({ block:'nearest' })
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [anchor, current, dismiss, group])

  function close() {
    dismiss()
    anchor.focus({ preventScroll:true })
  }
  function choose(tag: Region | '') {
    setLanguage(tag)
    close()
  }
  function enter(code: Language) {
    const choices = markets[code]
    if (choices.length === 1) choose(choices[0])
    else {
      last.current = code
      drill(code)
    }
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    const active = buttons[index]
    switch (event.key) {
      case 'Tab': close(); return
      case 'Escape':
      case 'ArrowLeft': if (group) drill(undefined); else close(); break
      case 'ArrowRight':
        if (active?.hasAttribute('aria-haspopup')) active.click()
        break
      case 'ArrowDown': buttons[(index + 1) % buttons.length].focus(); break
      case 'ArrowUp': buttons[(index + buttons.length - 1) % buttons.length].focus(); break
      case 'Home': buttons[0].focus(); break
      case 'End': buttons[buttons.length - 1].focus(); break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  return <div id={id} ref={panel} className="language-choices" role="menu"
    aria-label={group ? names[group] : t('Language')} onKeyDown={navigate}>
    <div className="language-title" aria-hidden="true">{t('Language')}<span>{current}</span></div>
    {group ? <>
      <button type="button" role="menuitem" tabIndex={-1} className="language-back" onClick={() => drill(undefined)}
        aria-label={t('Back') + ' · ' + names[group]}>
        <ArrowLeft size={16} aria-hidden /><span lang={group}>{names[group]}</span>
      </button>
      {markets[group].map(tag => (
        <button type="button" role="menuitemradio" tabIndex={-1} lang={tag} data-locale={tag} key={tag}
          aria-checked={!automatic && current === tag} onClick={() => choose(tag)}>
          {regions[tag]}{!automatic && current === tag && <Check size={16} aria-hidden />}
        </button>
      ))}
    </> : languages.map(code => {
      const choices = markets[code]
      const direct = choices.length === 1 ? choices[0] : undefined
      const active = !automatic && code === language
      return <button type="button" key={code} lang={direct ?? code} tabIndex={-1}
        role={direct ? 'menuitemradio' : 'menuitem'} aria-checked={direct ? active : undefined}
        aria-haspopup={direct ? undefined : 'menu'} aria-current={active ? 'true' : undefined}
        data-language={code} data-locale={direct} onClick={() => enter(code)}>
        <span>{names[code]}</span>
        <span className="language-region">
          {code === language ? shortRegion(current) : direct && shortRegion(direct)}
          {!direct && <ChevronRight size={16} aria-hidden />}
          {direct && active && <Check size={16} aria-hidden />}
        </span>
      </button>
    })}
    <button type="button" role="menuitemradio" aria-checked={automatic} tabIndex={-1} className="language-device" onClick={() => choose('')}>
      <MonitorSmartphone size={16} aria-hidden />{t('Device language')}
      {automatic && <Check size={16} aria-hidden />}
    </button>
  </div>
}

const sizes = ['Letter', 'A4', 'A3'] as const
type Paper = typeof sizes[number]
const paperKey = 'retwin.paper'
function preferredSize(): Paper {
  try {
    const saved = localStorage.getItem(paperKey)
    for (const size of sizes) if (saved === size) return size
  } catch { /* Continue with a local default. */ }
  return /-(US|CA|MX)\b/i.test(navigator.language) ? 'Letter' : 'A4'
}

// Only mounted by FieldSheet. Printed reference tags must retain their exact physical size.
export function PaperSize() {
  const [size, set] = useState(preferredSize)
  return <>
    <style>{'@page { size: ' + size + ' portrait; margin: 10mm }'}</style>
    <select className="paper-size" aria-label={t('Paper size')} value={size} onChange={e => {
      const next = sizes.find(key => key === e.target.value)
      if (!next) return
      set(next)
      try { localStorage.setItem(paperKey, next) } catch { /* Still print the selected size. */ }
    }}>
      {sizes.map(value => <option value={value} key={value}>{t(value)}</option>)}
    </select>
  </>
}
