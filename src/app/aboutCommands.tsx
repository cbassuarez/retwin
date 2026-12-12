import { t } from '../i18n'

// Keep button names in sync with the planner and let each language
// order the steps naturally. Only known labels become React elements.
export function commands(message: string, labels: Record<string, string>) {
  return t(message).split(/\{(\w+)\}/g).map((part, index) =>
    index % 2 ? <strong key={index}>{t(labels[part])}</strong> : part)
}
