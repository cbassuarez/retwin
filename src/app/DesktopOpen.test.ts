import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { newSession, parseSession, serializeSession } from '../lib/session'
import { fieldReport, phonePlan } from '../lib/transfer'
import { DesktopOpen, projectGroups, readLaunch, readSessionFile, RecentProjects } from './DesktopOpen'

const home = 'https://example.test/retwin/'
const project = newSession('wall', 'Working copy')
const backup = (name = 'room.retwin.json') => new File([serializeSession(project)], name)
const handle = (file: File) => ({ kind: 'file', getFile: async () => file })

describe('desktop file entry', () => {
  it('routes the manifest within scope, without claiming all JSON', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../public/manifest.webmanifest', import.meta.url), 'utf8'))
    expect(manifest.launch_handler.client_mode).toBe('navigate-new')
    const [handler] = manifest.file_handlers
    expect(new URL(handler.action, home).href).toBe(home)
    expect(handler.accept).toEqual({ 'application/vnd.retwin+json': ['.retwin', '.retwin.json'] })
  })
  it('retains the browser picker for legacy exports and opens all transfer variants directly', async () => {
    expect(renderToStaticMarkup(createElement(DesktopOpen, { onImport: vi.fn() }))).toContain('Import session')
    expect(await readSessionFile(backup('prior.json'))).toEqual(project)
    await expect(readSessionFile(backup('unrelated.json'),true)).rejects.toThrow('Drop')
    for (const file of [backup(), backup('Room.RETWIN'), backup('room.retwin (2).json'), phonePlan(project), fieldReport(project)]) {
      const expected = parseSession(await file.text())
      expect(await readSessionFile(file,true)).toEqual(expected)
      expect(await readLaunch({ files:[handle(file)],targetURL:home },home)).toEqual(expected)
    }
  })
  it('skips ordinary launches, off-scope targets and stale work URLs before fetching any files', async () => {
    const getFile = vi.fn(async () => backup())
    const files = [{kind:'file',getFile}]
    for (const targetURL of ['https://example.test/other/',home+'#work','https://other.test/retwin/'])
      expect(await readLaunch({ files,targetURL },home)).toBeUndefined()
    expect(await readLaunch({ files:[] },home)).toBeUndefined()
    await expect(readLaunch({ files:[...files,...files] },home)).rejects.toThrow('one Retwin')
    await expect(readLaunch({ files:[{kind:'directory'}] },home)).rejects.toThrow('one Retwin')
    expect(getFile).not.toHaveBeenCalled()
  })
  it('checks size before reading, and handles revoked permission and damaged files', async () => {
    const file = backup()
    const read = vi.spyOn(file, 'text')
    Object.defineProperty(file,'size',{value:32*1024*1024+1})
    await expect(readSessionFile(file,true)).rejects.toThrow('32 MiB')
    expect(read).not.toHaveBeenCalled()
    await expect(readSessionFile(new File([],'blank.retwin.json'))).rejects.toThrow('empty')
    await expect(readSessionFile(new File(['{}'],'fake.retwin.json'))).rejects.toThrow('session')
    const denied = {kind:'file',getFile:async () => { throw Error('denied') }}
    await expect(readLaunch({ files:[denied] },home)).rejects.toThrow('Import session')
    const report = fieldReport(project)
    const changed = new File([(await report.text()).replace('Working copy', 'Edited')], report.name)
    await expect(readSessionFile(changed,true)).rejects.toThrow('changed')
  })
  it('keeps unrelated projects available even with a recent report whose source is absent', async () => {
    const report = parseSession(await fieldReport(project).text())
    const local = newSession('wall','Unrelated layout')
    const sessions = [report,local]
    expect(projectGroups(sessions).map(g => g.items)).toEqual([[local],[report]])
    const html = renderToStaticMarkup(createElement(RecentProjects, { sessions,onOpen:vi.fn() }))
    expect(html).toContain('Unrelated layout')
    expect(html).toContain('Read-only reports')
    expect(html).toContain('Working copy')
    expect(html).not.toContain(project.thingId)
  })
})
