// The model step opens a layout and asks for its tape picker in one tap. The
// workspace mounts after the scan files load, so keep the request for a short
// time and only for that layout. Reading it does not clear it: React may render
// a component twice before it mounts. The picker clears it when it opens.
let pending: { id: string; until: number; camera: boolean } | undefined

export function requestTape(id: string) {
  pending = { id, until: performance.now() + 20000, camera: false }
}

// In the iPhone app and App Clip, a plan from Safari already has its tape. It
// opens straight into the camera, like the camera step on Android.
export function requestCamera(id: string) {
  pending = { id, until: performance.now() + 20000, camera: true }
}

function wants(id: string) {
  return !!pending && pending.id === id && performance.now() <= pending.until
}

export function wantsTape(id: string) {
  return wants(id) && !pending!.camera
}

export function wantsCamera(id: string) {
  return wants(id) && pending!.camera
}

export function clearTape() {
  pending = undefined
}

// The camera's model sheet asks the app to open another layout. The camera
// closes with the workspace; the new layout opens at its tape picker.
export const layoutEvent = 'retwin-layout'
export function openLayout(id: string) {
  window.dispatchEvent(new CustomEvent<string>(layoutEvent, { detail: id }))
}
