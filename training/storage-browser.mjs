// Run with node training/storage-browser.mjs. PLAYWRIGHT_MODULE may point at
// an optional external Playwright installation. No app server or user profile.
import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/lib/session.ts', import.meta.url))],
  platform: 'browser', format: 'iife', globalName: 'RetwinStorage', bundle: true, write: false,
})
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE })
const origin = 'http://127.0.0.1:38544'
const errors = []

async function openTab(context) {
  const page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(origin + '/')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.evaluate(() => {
    const { store, newSession, SessionWriter, storageErrorMessage } = RetwinStorage
    window.readJob = async id => (await store.listSessions()).find(s => s.thingId === id)
    window.digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    window.noteDigest = s => digest(new TextEncoder().encode(s.attributes.notes))
    window.openJob = async id => {
      window.job = await readJob(id)
      window.writer = new SessionWriter(job)
    }
    window.attempt = async operation => {
      try { await operation() }
      catch (e) { return { name: e.name, message: storageErrorMessage(e) } }
    }
    window.layout = (name, files) => {
      const s = newSession('wall', name)
      const blobs = files.map(({ name, size, type }) => ({ id: name, name, size, type }))
      s.features.twin.properties.scans.push({ id: 'scan', name, blobs, triangles: 1, visible: true })
      return s
    }
  })
  return page
}

async function quota(a, b, context) {
  // Let Chromium abort actual IndexedDB transactions. No intercepted writes,
  // mocked storage estimates or attempts to fill the host disk.
  const cdp = await context.newCDPSession(a)
  await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 64 * 1024 })
  const limited = await cdp.send('Storage.getUsageAndQuota', { origin })
  assert(limited.overrideActive && limited.quota === 64 * 1024)
  const failedLayout = await a.evaluate(async () => {
    window.files = [new File(['mesh'], 'mesh.obj'), new File([new Uint8Array(1024 * 1024)], 'texture.png')]
    window.draft = layout('Large mesh', files)
    return attempt(() => RetwinStorage.saveLayout(draft, files))
  })
  assert.equal(failedLayout?.name, 'QuotaExceededError', 'Chromium should reject the oversized layout')
  assert.match(failedLayout.message, /no more storage/i)
  assert.deepEqual(await b.evaluate(async () => {
    const { store } = RetwinStorage
    return [(await store.listSessions()).length, !!await store.getBlob('mesh.obj'), !!await store.getBlob('texture.png')]
  }), [0, false, false], 'failed layout must leave neither metadata nor partial files')

  const edit = await a.evaluate(async () => {
    const tiny = [new File(['keep until commit'], 'small.obj')]
    const before = layout('Small mesh', tiny)
    await RetwinStorage.saveLayout(before, tiny)
    await openJob(before.thingId)
    job.features.twin.properties.scans = []
    // Random synthetic bytes keep a large notes field from compressing away.
    job.attributes.notes = Array.from({ length: 32 }, () =>
      btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16384))))).join('')
    const digest = await noteDigest(job)
    const failure = await attempt(() => writer.save(job))
    return { id: job.thingId, original: before.attributes.updatedAt, after: job.attributes.updatedAt, failure, digest }
  })
  assert.equal(edit.failure?.name, 'QuotaExceededError', 'Chromium should abort the oversized edit')
  assert.equal(edit.after, edit.original, 'failed edit must retain its original version')
  assert.deepEqual(await b.evaluate(async id => {
    const s = await readJob(id)
    return [s.attributes.updatedAt, s.attributes.notes, s.features.twin.properties.scans.length,
      await (await RetwinStorage.store.getBlob('small.obj'))?.text()]
  }, edit.id), [edit.original, '', 1, 'keep until commit'])

  // The second tab starts from a saved, nonempty project and adds a separate
  // mesh and texture. Its failed write must leave the old scan accessible.
  const added = await b.evaluate(async () => {
    const original = [new File(['original'], 'source.obj')]
    const source = layout('Add a scan', original)
    await RetwinStorage.saveLayout(source, original)
    await openJob(source.thingId)
    const bytes = new Uint8Array(1024 * 1024)
    bytes[0] = 63
    bytes[bytes.length - 1] = 161
    const files = [new File(['addition'], 'extra.obj'), new File([bytes], 'extra.png')]
    const scan = layout('Second scan', files).features.twin.properties.scans[0]
    scan.id = 'second'
    scan.blobs.forEach((blob, i) => { blob.id = 'added-' + i })
    window.attachments = files.map((file, i) => ({ file, id: scan.blobs[i].id }))
    job.features.twin.properties.scans.push(scan)
    const failure = await attempt(() => writer.save(job, attachments))
    return { id: job.thingId, original: source.attributes.updatedAt, failure, digest: await digest(bytes) }
  })
  const unchanged = async () => assert.deepEqual(await a.evaluate(async id => {
    const s = await readJob(id)
    const { getBlob } = RetwinStorage.store
    return [s.attributes.updatedAt, s.features.twin.properties.scans.map(m => m.id),
      await (await getBlob('source.obj'))?.text(), !!await getBlob('added-0'), !!await getBlob('added-1'),
      await (await getBlob('small.obj'))?.text()]
  }, added.id), [added.original, ['scan'], 'original', false, false, 'keep until commit'])
  assert.equal(added.failure?.name, 'QuotaExceededError', 'Chromium should abort the added scan and both files')
  await unchanged()

  await cdp.send('Storage.overrideQuotaForOrigin', { origin })
  // Fail on the second file, after the first was already queued for insertion.
  for (const fault of ['name', 'size', 'collision', 'omitted', 'stored-name', 'stored-size']) {
    const error = await b.evaluate(async fault => {
      const copy = structuredClone(job)
      const files = attachments.map(item => ({ ...item }))
      const original = copy.features.twin.properties.scans[0].blobs[0]
      const second = copy.features.twin.properties.scans[1].blobs[1]
      if (fault === 'name') second.name = 'wrong.png'
      if (fault === 'size') second.size++
      if (fault === 'collision') second.id = files[1].id = 'small.obj'
      if (fault === 'omitted') files.pop()
      if (fault === 'stored-name') original.name = 'wrong.obj'
      if (fault === 'stored-size') original.size++
      return attempt(() => writer.save(copy, files))
    }, fault)
    assert(error, 'unsafe scan accepted for ' + fault)
    if (fault === 'collision') assert.equal(error?.name, 'ConstraintError')
    else assert.match(error.message, /scan file/i)
    await unchanged()
  }
  await b.evaluate(() => writer.save(job, attachments))
  assert.deepEqual(await a.evaluate(async id => {
    const s = await readJob(id)
    const { getBlob } = RetwinStorage.store
    return [s.features.twin.properties.scans.map(m => m.blobs.map(b => b.id)),
      await (await getBlob('source.obj')).text(), await (await getBlob('added-0')).text(),
      await digest(await (await getBlob('added-1')).arrayBuffer())]
  }, added.id), [[['source.obj'], ['added-0', 'added-1']], 'original', 'addition', added.digest])
  console.log('PASS  Added scan rolls back on quota, metadata mismatch or ID collision and retries intact')

  await a.evaluate(async () => {
    await writer.save(job) // Same tab, writer and unsaved draft.
    await RetwinStorage.saveLayout(draft, files)
  })
  assert.deepEqual(await b.evaluate(async id => {
    const { store } = RetwinStorage
    const s = await readJob(id)
    return [(await store.listSessions()).length, await noteDigest(s),
      s.features.twin.properties.scans.length, !!await store.getBlob('small.obj'),
      await (await store.getBlob('mesh.obj'))?.text(), (await store.getBlob('texture.png'))?.size]
  }, edit.id), [3, edit.digest, 0, false, 'mesh', 1024 * 1024])
  console.log('PASS  Chromium quota aborts, atomic layout and scan removal, retry on the same writer')
}

async function concurrentEdits(a, b) {
  const { id, version } = await a.evaluate(async () => {
    const s = RetwinStorage.newSession('wall', 'Race')
    await RetwinStorage.store.saveSession(s)
    return { id: s.thingId, version: Date.parse(s.attributes.updatedAt) }
  })
  const tabs = [a, b]
  await Promise.all(tabs.map(page => page.evaluate(id => openJob(id), id)))
  await Promise.all(tabs.map(page => page.evaluate(() => {
    window.conflicts = []
    window.stopWatching = writer.watch(message => conflicts.push(message))
  })))
  const race = await Promise.all(tabs.map((page, index) => page.evaluate(async index => {
    job.attributes.notes = 'tab ' + index
    // Force a clock collision so the winning commit must advance its version.
    Date.now = () => Date.parse(job.attributes.createdAt)
    return attempt(() => writer.save(job))
  }, index)))
  assert.equal(race.filter(Boolean).length, 1, 'exactly one writer may win the same revision')
  const loser = race.findIndex(Boolean), winner = 1 - loser
  const conflict = /changed or was removed in another window/i
  assert.match(race[loser].message, conflict)
  const stale = tabs[loser], fresh = tabs[winner]
  await stale.waitForFunction(() => conflicts.length > 0)
  assert.match(await stale.evaluate(() => conflicts[0]), conflict)
  assert.deepEqual(await fresh.evaluate(() => conflicts), [], 'own write notification must be harmless')
  const attempts = await stale.evaluate(async id => {
    const saved = await readJob(id) // Refresh the list without reopening this tab's writer.
    return [saved.attributes.notes, Date.parse(saved.attributes.updatedAt),
      await attempt(() => writer.save(job)), await attempt(() => RetwinStorage.store.deleteSession(job))]
  }, id)
  assert.deepEqual(attempts.slice(0, 2), ['tab ' + winner, version + 1])
  for (const error of attempts.slice(2)) assert.match(error.message, conflict)
  await fresh.evaluate(async () => {
    job.attributes.notes = 'first'
    const first = writer.save(job)
    job.attributes.notes = 'second'
    const second = writer.save(job)
    job.attributes.notes = 'not submitted'
    await Promise.all([first, second])
  })
  const last = await stale.evaluate(async id => {
    const saved = await readJob(id)
    await RetwinStorage.store.deleteSession(saved)
    return [saved.attributes.notes, Date.parse(saved.attributes.updatedAt)]
  }, id)
  assert.deepEqual(last, ['second', version + 3], 'queued saves must commit immutable snapshots in order')
  await fresh.waitForFunction(() => conflicts.length > 0)
  assert.match(await fresh.evaluate(() => conflicts[0]), conflict)
  await Promise.all(tabs.map(page => page.evaluate(() => stopWatching())))
  const error = await fresh.evaluate(() => attempt(() => writer.save(job)))
  assert.match(error.message, conflict)
  assert.equal(await stale.evaluate(id => readJob(id), id), undefined, 'a stale tab resurrected a deleted job')
  console.log('PASS  Two-tab race, stale edit and delete, queued snapshots and no resurrection')
}

async function sharedFiles(a, b) {
  const original = await a.evaluate(async () => {
    const files = [new File(['shared'], 'shared.obj'), new File(['private'], 'private.png')]
    const s = layout('First project', files)
    await RetwinStorage.saveLayout(s, files)
    return s.thingId
  })
  await b.evaluate(async id => {
    const source = await readJob(id)
    const copy = RetwinStorage.newSession('wall', 'Second project')
    const scan = source.features.twin.properties.scans[0]
    scan.blobs = scan.blobs.slice(0, 1)
    copy.features.twin.properties.scans.push(scan)
    await RetwinStorage.store.saveSession(copy)
    await openJob(copy.thingId)
  }, original)
  await a.evaluate(async id => RetwinStorage.store.deleteSession(await readJob(id)), original)
  assert.deepEqual(await b.evaluate(async () => {
    const { store } = RetwinStorage
    return [await (await store.getBlob('shared.obj'))?.text(), !!await store.getBlob('private.png')]
  }), ['shared', false])
  await b.evaluate(async () => {
    job.features.twin.properties.scans = []
    await writer.save(job)
  })
  assert.equal(await a.evaluate(async () => !!await RetwinStorage.store.getBlob('shared.obj')), false)
  console.log('PASS  Project deletion keeps shared scans until the last reference is removed')
}

try {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  await context.route('**/*', route => route.request().url() === origin + '/'
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Storage test</title>' })
    : route.abort())
  const [a, b] = await Promise.all([openTab(context), openTab(context)])
  await quota(a, b, context)
  await sharedFiles(a, b)
  await concurrentEdits(a, b)
  assert.deepEqual(errors, [])
  console.log('Verified on Chromium ' + browser.version())
} finally {
  await browser.close()
}
