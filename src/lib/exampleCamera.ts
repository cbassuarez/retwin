// Development only (ReceivePlan.tsx loads it under import.meta.env.DEV). The App
// Clip's Xcode run opens ?camera=example (native/clip/project.yml). A fresh
// install has no layouts and no plan from Safari, so make the plan of the web's
// own example, the exhibit, and the link Safari would send: encrypted, with the
// camera mark. The phone rebuilds the exhibit from the plan, as for any handoff.
import { cameraMark } from './appClip'
import { setExhibit } from './exampleExhibit'
import { makePhoneLink } from './phoneLink'
import { newSession, resetStartTags, setStock } from './session'
import { stockById } from './tape'
import { phonePlan } from './transfer'

export async function exampleCameraLink(href: string) {
  const s = newSession('wall', 'Example exhibit')
  setStock(s, stockById('painters-blue-48'))
  resetStartTags(s, .15)
  setExhibit(s)
  const link = await makePhoneLink(phonePlan(s), new URL('./', href).href)
  if (!link) throw Error('The example plan does not fit in a link.')
  const url = new URL(link.url)
  url.search = '?' + cameraMark
  return url.href
}
