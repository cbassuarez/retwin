// On iPhone, the camera runs this site inside the retwin App Clip, with Apple's AR
// tracking. Safari has no WebXR, so an iPhone has one way to the camera: the App Clip.
// It opens from a page with its card, at clipPath. The plan stays in the fragment.
//
// The build sets the App Clip's bundle ID (repository variable RETWIN_APP_CLIP). With
// it, the computer's phone code points at clipPath too: an iPhone camera offers the
// App Clip, and other phones continue to this site.
import type { SessionThing } from './session'

export const appClip: string = import.meta.env.VITE_APP_CLIP ?? ''
export const clipPath = 'c/'

/** iPhone, iPad and iPod touch, including an iPad that reports a desktop browser. */
export function appleTouch(device: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator) {
  return /iP(hone|ad|od)/.test(device.userAgent) || (device.platform === 'MacIntel' && device.maxTouchPoints > 1)
}

/** The retwin app or App Clip shows this page. Its camera opens in place (nativeXR.ts). */
export function inShell(host: { __retwinNative?: unknown } = globalThis as { __retwinNative?: unknown }) {
  return !!host.__retwinNative
}

/**
 * Inside the app and the App Clip, Apple's rules apply: no web checkout, no price and no
 * license code (App Review 3.1.1), and no job gate that only a web purchase can open.
 * Pro is sold on the web. See docs/pricing.md. Change this one check when the app sells Pro.
 */
export function webSales(host: { __retwinNative?: unknown } = globalThis as { __retwinNative?: unknown }) {
  return !inShell(host)
}

/** On iPhone, the camera is in the App Clip. Never inside the app or the App Clip: that would open the start page again. */
export function offerClip() {
  return appleTouch() && !inShell()
}

/** Where a phone code or the App Clip button sends the plan. */
export function phoneBase(href = location.href) {
  return new URL(appClip ? './' + clipPath : './', href).href
}

/** The camera mark on an App Clip link. The plan comes from Safari on the same phone,
 * so the App Clip opens it in the camera without the phone code check. */
export const cameraMark = 'camera'

/** The App Clip link for this layout, or null when the plan is too large for a link. */
export async function clipLink(session: SessionThing) {
  const [{ makePhoneLink }, { phonePlan }] = await Promise.all([import('./phoneLink'), import('./transfer')])
  const link = await makePhoneLink(phonePlan(session), new URL('./' + clipPath, location.href).href)
  if (!link) return null
  const url = new URL(link.url)
  url.search = '?' + cameraMark
  return url.href
}
