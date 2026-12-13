// On iPhone, the camera runs this site inside the retwin App Clip, with Apple's AR
// tracking. Safari has no WebXR. The App Clip opens from a page with its card, at
// clipPath. The phone code points there too: an iPhone camera offers the App Clip,
// and other phones continue to this site. The plan stays in the fragment.
//
// The build sets the App Clip's bundle ID (repository variable RETWIN_APP_CLIP).
// Until then, the site keeps its plain phone code and offers no App Clip.
import type { SessionThing } from './session'

export const appClip: string = import.meta.env.VITE_APP_CLIP ?? ''
export const clipPath = 'c/'

/** iPhone, iPad and iPod touch, including an iPad that reports a desktop browser. */
export function appleTouch(device: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator) {
  return /iP(hone|ad|od)/.test(device.userAgent) || (device.platform === 'MacIntel' && device.maxTouchPoints > 1)
}

/** Where a phone code or the App Clip button sends the plan. */
export function phoneBase(href = location.href) {
  return new URL(appClip ? './' + clipPath : './', href).href
}

/** The App Clip link for this layout, or null when the plan is too large for a link. */
export async function clipLink(session: SessionThing) {
  const [{ makePhoneLink }, { phonePlan }] = await Promise.all([import('./phoneLink'), import('./transfer')])
  return (await makePhoneLink(phonePlan(session), phoneBase()))?.url ?? null
}
