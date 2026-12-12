import { deflateSync, inflateSync } from 'fflate'
import { parseSession, type SessionThing } from './session'

// A link is a bearer copy. Keep the key material and the plan together in the
// fragment, outside the HTTP request. Anyone with the entire QR can open it.
const prefix = '#receive=1.'
const context = new TextEncoder().encode('retwin:phone:v1')
// Keep the symbol, including its quiet zone, within 145 modules so a
// 290px-wide display can draw each module at least two pixels across.
const maxURL = 1300
const maxPlan = 65535
const headerSize = 32 + 32 + 12 // random seed, HKDF salt, GCM IV
const tagSize = 16

// This preset DEFLATE dictionary is part of v1. Keep it frozen across changes
// to session defaults. It saves space without removing or rounding any fields.
const dictionary = new TextEncoder().encode([
  '{"thingId":"retwin:","policyId":"retwin:","definition":"retwin:session:1.0.0","attributes":{',
  '"name":"Example room","profileId":"wall","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-',
  '","units":"in","notes":"","handoff":{"kind":"plan","planId":"retwin:","revision":""}},',
  '"features":{"key":{"properties":{"scene":{"floorToCenter":1.2191999999999998,"shapes":[',
  '{"id":"square","label":"Wall square","kind":"square","center":[0,0],"size":0.9144,"rotation":0,',
  '"tapeWidth":0.048,"edge":"outer","key":true,"color":[78,141,208],"tapeWidthSigma":0.0005,',
  '"edgeRag":0.00015,"stockId":"painters-blue-48"}],"tags":[{"id":0,"size":0.15,"plane":"wall",',
  '"center":[0,0.5821999999999999,0],"angle":0,"status":"approx","sigma":0.03},',
  '{"id":1,"size":0.15,"plane":"wall","center":[0.5821999999999999,0,0],"angle":0,"status":"approx",',
  '"sigma":0.03}]},"tolerance":{"green":0.00635,"yellow":0.019049999999999997}}},',
  '"tagMap":{"properties":{"tags":[{"id":0,"size":0.15,"plane":"wall","center":[',
  ']}},"camera":{"properties":{"hfovDeg":68,"calibrated":false,"focalSigma":0.02}},',
  '"site":{"properties":{"tapeWidth":0.048,"diameters":{},"floorToCenter":1.2191999999999998,',
  '"roomSide":"n/a","tapeStockId":"painters-blue-48"}},"twin":{"properties":{"scans":[{"id":"scan',
  '","name":"Example room","visible":true,"triangles":14,"blobs":[],"toKey":[1,0,0,0,0,1,0,',
  '-1.2191999999999998,0,0,1,0,0,0,0,1],"wallFit":{"start":[-2,0,0],"end":[2,0,0],"span":4},',
  '"section":{"cut":0.0508}}]}},"checks":{"properties":{"entries":[],"trust":1}},',
  '"layout":{"properties":{"lines":[{"id":"s","label":"Example room · 1","plane":"floor","pts":[',
  '[-2,-1.2191999999999998,2.4],[-2,-1.2191999999999998,0]],"source":"twin-section","scanId":"scan"}]}}}}',
].join(''))

type Bytes = Uint8Array<ArrayBuffer>

async function cipher(header: Bytes) {
  const seed = await crypto.subtle.importKey('raw', header.subarray(0, 32), 'HKDF', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: header.subarray(32, 64), info: context },
    seed, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
  return { key, params: { name: 'AES-GCM', iv: header.subarray(64, headerSize), additionalData: context } }
}

function encode(bytes: Bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function decode(hash: string) {
  if (hash.length > maxURL || !hash.startsWith(prefix)) throw Error('Invalid phone link.')
  const data = hash.slice(prefix.length)
  const bytes = Uint8Array.from(atob(data.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
  if (bytes.length <= headerSize + tagSize || encode(bytes) !== data) throw Error('Invalid phone link.')
  return bytes
}

function parsePlan(bytes: Bytes) {
  const plan = parseSession(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (plan.attributes.handoff?.kind !== 'plan') throw Error('Choose a phone plan.')
  return plan
}

/** A short reference for comparing screens. It does not unlock the plan. */
export async function phoneLinkCode(hash: string) {
  const digest = await crypto.subtle.digest('SHA-256', decode(hash))
  const hex = new DataView(digest).getUint32(0).toString(16).padStart(8, '0').toUpperCase()
  return hex.slice(0, 4) + '-' + hex.slice(4)
}

/** Return null for plans that need the existing file transfer instead. */
export async function makePhoneLink(file: File, base: string) {
  if (file.size > maxPlan) return null
  const target = new URL(base)
  if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password)
    throw Error('Invalid phone destination.')
  target.search = ''
  target.hash = ''
  const raw = new Uint8Array(await file.arrayBuffer())
  parsePlan(raw)
  const compressed = deflateSync(raw, { dictionary, level: 9 })
  const size = headerSize + compressed.length + tagSize
  if (target.href.length + prefix.length + Math.ceil(size * 4 / 3) > maxURL) return null

  const packet = new Uint8Array(size)
  crypto.getRandomValues(packet.subarray(0, headerSize))
  const { key, params } = await cipher(packet)
  const sealed = await crypto.subtle.encrypt(params, key, compressed)
  packet.set(new Uint8Array(sealed), headerSize)
  target.hash = prefix + encode(packet)

  const { default: qrcode } = await import('qrcode-generator')
  const qr = qrcode(0, 'M')
  qr.addData(target.href, 'Byte')
  qr.make()
  const length = qr.getModuleCount()
  const modules = Array.from({ length }, (_, y) => Array.from({ length }, (_, x) => qr.isDark(y, x)))
  return { url: target.href, code: await phoneLinkCode(target.hash), modules }
}

export async function readPhoneLink(hash: string): Promise<SessionThing> {
  const packet = decode(hash)
  const { key, params } = await cipher(packet)
  const compressed = await crypto.subtle.decrypt(params, key, packet.subarray(headerSize))
  // fflate truncates to a supplied buffer. Reserve a sentinel byte so an
  // oversized payload cannot be mistaken for a valid truncated plan.
  const raw = inflateSync(new Uint8Array(compressed), { dictionary, out: new Uint8Array(maxPlan + 1) })
  if (raw.length > maxPlan) throw Error('Plan too large.')
  return parsePlan(raw)
}
