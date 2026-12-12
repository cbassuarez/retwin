import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { examplePath } from './exampleRoom'
import { makePhoneLink, phoneLinkCode, readPhoneLink } from './phoneLink'
import { newSession, resetStartTags, setFloor, setStock, uid } from './session'
import { stockById } from './tape'
import { fieldReport, importTransfer, phonePlan } from './transfer'

const base = 'https://example.com/retwin/'
const warning = 'The original floor or edges need a separate check. Preview only.'

function example() {
  const s = newSession('wall', 'Example room')
  s.attributes.notes = 'Galería 北 · West wall'
  setStock(s, stockById('painters-blue-48'))
  setFloor(s, 48 * .0254)
  resetStartTags(s, .15)
  const y = -s.features.site.properties.floorToCenter
  const id = uid('scan')
  s.features.twin.properties.scans = [{
    id, name: 'Example room', visible: true, triangles: 14,
    blobs: [{ id: 'private', name: 'room.obj', type: '', size: 2048 }],
    toKey: [1,0,0,0,0,1,0,y,0,0,1,0,0,0,0,1],
    wallFit: { start: [-2,0,0], end: [2,0,0], span: 4 },
    section: { cut: .0508 }, reviewNote: warning,
  }]
  s.features.layout.properties.lines = [{
    id: uid('s'), label: 'Example room · 1', plane: 'floor', source: 'twin-section', scanId: id,
    pts: examplePath.map(([x,z]) => [x,y,z]),
  }]
  return s
}

async function send(file: File) {
  const link = await makePhoneLink(file, base + '?old=search#work')
  if (!link) throw Error('Example plan did not fit.')
  return { ...link, hash: new URL(link.url).hash }
}

// Build a valid v1 envelope without using the sender's safeguards. A reader
// must enforce its own size and plan checks even when the GCM tag is valid.
function packet(text: string) {
  const info = Buffer.from('retwin:phone:v1')
  const seed = randomBytes(32), salt = randomBytes(32), iv = randomBytes(12)
  const key = hkdfSync('sha256', seed, salt, info, 32)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key), iv)
  cipher.setAAD(info)
  const body = cipher.update(deflateRawSync(text))
  return '#receive=1.' + Buffer.concat([seed, salt, iv, body, cipher.final(), cipher.getAuthTag()]).toString('base64url')
}

describe('phone QR', () => {
  it('fits the example room and keeps its exact phone copy, warning, tape and lineage in the fragment', async () => {
    const s = example()
    const file = phonePlan(s)
    const { url, hash, code, modules } = await send(file)
    expect(url).toBe(base + hash)
    expect(hash).toMatch(/^#receive=1\.[A-Za-z0-9_-]+$/)
    expect(code).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/)
    expect(await phoneLinkCode(hash)).toBe(code)
    expect(modules.length).toBeLessThan(100)
    expect(modules.every(row => row.length === modules.length)).toBe(true)
    expect(modules[2].slice(0, 7)).toEqual([true, false, true, true, true, false, true])
    const received = await readPhoneLink(hash)
    expect(JSON.stringify(received)).toBe(await file.text())
    const job = await importTransfer(received, [], async () => false)
    expect(job.attributes.handoff).toMatchObject({ kind: 'field', planId: s.thingId })
    expect(job.features.twin.properties.scans[0]).toMatchObject({ reviewNote: warning, blobs: [] })
    expect(job.features.site.properties.tapeStockId).toBe('painters-blue-48')
    expect(job.features.layout).toEqual(s.features.layout)
  })

  it('uses a fresh key, salt and IV even when displaying the exact same file twice', async () => {
    const file = phonePlan(example())
    const a = await send(file), b = await send(file)
    const bytes = (hash: string) => Buffer.from(hash.split('.')[1], 'base64url')
    for (const [from, to] of [[0, 32], [32, 64], [64, 76]]) {
      expect(bytes(a.hash).subarray(from, to)).not.toEqual(bytes(b.hash).subarray(from, to))
    }
    expect(await readPhoneLink(a.hash)).toEqual(await readPhoneLink(b.hash))
  })

  it('rejects changed key material, encrypted bytes, tag, version and malformed fragments', async () => {
    const { hash } = await send(phonePlan(example()))
    const [version, data] = hash.split('.')
    const bytes = Buffer.from(data, 'base64url')
    for (const index of [0, 32, 64, 76, bytes.length - 1]) {
      const damaged = Buffer.from(bytes)
      damaged[index] ^= 1
      await expect(readPhoneLink(version + '.' + damaged.toString('base64url'))).rejects.toThrow()
    }
    for (const bad of [hash.replace('=1.', '=2.'), hash.slice(0, -3), hash + '=', '#receive=1.', hash.repeat(10)])
      await expect(readPhoneLink(bad)).rejects.toThrow()
  })

  it('accepts only valid phone plans', async () => {
    const s = newSession('wall')
    await expect(makePhoneLink(fieldReport(s), base)).rejects.toThrow()
    await expect(readPhoneLink(packet(await fieldReport(s).text()))).rejects.toThrow('Choose a phone plan.')
    const invalid = JSON.parse(await phonePlan(s).text())
    invalid.features.key.properties.scene.shapes[0].size += .1
    await expect(makePhoneLink(new File([JSON.stringify(invalid)], 'edited.json'), base)).rejects.toThrow()
    await expect(readPhoneLink(packet(JSON.stringify(invalid)))).rejects.toThrow('has changed')
    await expect(makePhoneLink(phonePlan(s), 'file:///example')).rejects.toThrow()
  })

  it('limits decompression even when the first 65535 bytes form a complete valid plan', async () => {
    const text = await phonePlan(newSession('wall')).text()
    expect(JSON.stringify(await readPhoneLink(packet(text)))).toBe(text)
    await expect(readPhoneLink(packet(text + ' '.repeat(100000)))).rejects.toThrow('Plan too large.')
  })

  it('falls back to a file for both high entropy and very large but compressible plans', async () => {
    const s = example()
    s.attributes.notes = Buffer.from(crypto.getRandomValues(new Uint8Array(2048))).toString('hex')
    expect(await makePhoneLink(phonePlan(s), base)).toBeNull()
    s.attributes.notes = 'a'.repeat(65536)
    expect(await makePhoneLink(phonePlan(s), base)).toBeNull()
  })

  it('includes the deployment path in the density limit', async () => {
    const file = phonePlan(example())
    const { url } = await send(file)
    const path = base + 'a'.repeat(1300 - url.length)
    const limit = await makePhoneLink(file, path)
    expect(limit?.url).toHaveLength(1300)
    expect(limit!.modules.length + 8).toBeLessThanOrEqual(145)
    expect(await makePhoneLink(file, path + 'a')).toBeNull()
  })
})
