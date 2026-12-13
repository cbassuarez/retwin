import { matchLocale, resolveLocale, translate, type Catalog, type Values } from './core'
import site from './public'
import faq from './faq'
import handoff from './handoff'
import planning from './planning'
import field from './field'
import workspace from './workspace'
import operator from './messages'
import session from './session'
import install from './install'
import account from './account'
import accountDesigns from './accountDesigns'
import sourceChecks from './sourceChecks'
import camera from './camera'
import { pointImport } from './pointImport'
import models from './models'
import pro from './pro'

export const catalogs: Catalog[] = [operator, site, faq, handoff, planning, field, workspace, session, install, account, accountDesigns, sourceChecks, camera, pointImport, models, pro]
const messages: Catalog = Object.assign(Object.create(null), ...catalogs)
const key = 'retwin.language'
const subscribers = new Set<() => void>()

type Preference = { tag:string; source:'device' | 'saved' | 'link' }

function devicePreference(): Preference {
  const tags = [...(navigator.languages ?? []), navigator.language].filter(Boolean)
  if (!tags.length) tags.push(Intl.DateTimeFormat().resolvedOptions().locale)
  return { tag:resolveLocale(tags), source:'device' }
}

function initialPreference(): Preference {
  if (typeof window === 'undefined') return { tag:'en-US', source:'device' }
  const query = matchLocale(new URL(location.href).searchParams.get('lang'))
  if (query) return { tag:query, source:'link' }
  try {
    const saved = matchLocale(localStorage.getItem(key))
    if (saved) return { tag:saved, source:'saved' }
  } catch { /* Storage can be blocked independently of the planner. */ }
  return devicePreference()
}

let current = initialPreference()
export const languagePreference = () => current
export const locale = () => current.tag
export const languageQuery = () => current.source === 'link' ? '?lang=' + current.tag : ''
export const t = (english: string, values?: Values) => translate(messages, current.tag, english, values)

function apply(next: Preference) {
  if (next.tag === current.tag && next.source === current.source) return
  current = next
  document.documentElement.lang = current.tag
  subscribers.forEach(fn => fn())
}

// Detect changes without saving an inferred language as a user choice.
export function watchLanguage() {
  function changed() {
    if (current.source === 'device') apply(devicePreference())
  }
  function restored(event: PageTransitionEvent) {
    if (event.persisted) apply(initialPreference())
  }
  window.addEventListener('languagechange', changed)
  window.addEventListener('pageshow', restored)
  return () => {
    window.removeEventListener('languagechange', changed)
    window.removeEventListener('pageshow', restored)
  }
}

export function subscribeLanguage(listener: () => void) {
  subscribers.add(listener)
  return () => { subscribers.delete(listener) }
}
export function setLanguage(tag: string) {
  const selected = matchLocale(tag)
  try {
    if (selected) localStorage.setItem(key, selected)
    else localStorage.removeItem(key)
  } catch { /* Keep the in-memory selection. */ }
  const url = new URL(location.href)
  if (url.searchParams.has('lang')) {
    url.searchParams.delete('lang')
    history.replaceState(history.state, '', url)
  }
  apply(selected ? { tag:selected, source:'saved' } : devicePreference())
}

// Inputs and files keep canonical values. Measurements shown to people never use grouping separators.
export function formatNumber(value: number, digits?: number) {
  if (!Number.isFinite(value)) return '—'
  return value.toLocaleString(current.tag, { useGrouping: false, minimumFractionDigits: digits, maximumFractionDigits: digits ?? 12 })
}

// Translate a preformatted dimension without changing its precision or rounding.
const separators = new Map<string, string>()
export function displayMeasure(text: string) {
  let decimal = separators.get(current.tag)
  if (!decimal) {
    decimal = new Intl.NumberFormat(current.tag).formatToParts(1.1).find(part => part.type === 'decimal')?.value ?? '.'
    separators.set(current.tag, decimal)
  }
  return decimal === '.' ? text : text.replace(/(\d)\.(?=\d)/g, '$1' + decimal)
}

// For unsigned free-text dimensions. Never guess whether a separator means thousands.
export function decimalInput(text: string) {
  const value = text.trim()
  if (displayMeasure('1.2') !== '1,2') return value
  return /^(?:\d+(?:,\d+)?|,\d+)$/.test(value) ? value.replace(',', '.') : ''
}
