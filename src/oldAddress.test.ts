// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteReport, listReports, saveReport } from './db'
import { newAddressFor, removeInstalledApp, start } from './oldAddress'
import { SAMPLE_REPORT } from './test/sampleReport'

const BASE = '/Receipts-Express/'
const SCOPE = `${location.origin}${BASE}`

describe('the page at the old address', () => {
  let cacheNames: string[]
  const unregistered: string[] = []

  beforeEach(async () => {
    unregistered.length = 0
    cacheNames = [`workbox-precache-v2-${SCOPE}`, 'docs-pages', 'tesseract-engine', 'other-site-v7', `workbox-precache-v2-${location.origin}/other/`]
    vi.stubGlobal('caches', {
      keys: async () => [...cacheNames],
      delete: async (name: string) => (cacheNames = cacheNames.filter((n) => n !== name)),
    })
    const worker = (scope: string) => ({ scope, unregister: async () => unregistered.push(scope) })
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistrations: async () => [worker(SCOPE), worker(`${location.origin}/other/`)] },
    })
    document.body.innerHTML = '<p id="message"></p><p id="backup" hidden><button id="back-up"></button></p><p id="result"></p>'
    history.replaceState(null, '', BASE)
    for (const r of await listReports()) await deleteReport(r.id)
  })

  it('sends a link to the matching page, and everything else to the app', () => {
    expect(newAddressFor(`${BASE}docs/privacy.html`, BASE)).toBe('https://fareleaf.com/docs/privacy.html')
    expect(newAddressFor(`${BASE}LICENSE.txt`, BASE)).toBe('https://fareleaf.com/LICENSE.txt')
    for (const path of [BASE, `${BASE}index.html`, `${BASE}nope`, '/', `${BASE}/evil.example/`, `${BASE}docs/../x.html`])
      expect(newAddressFor(path, BASE), path).toBe('https://fareleaf.com/')
  })

  it('removes this app and leaves the other sites of the account alone', async () => {
    await removeInstalledApp(BASE)
    expect(unregistered).toEqual([SCOPE])
    expect(cacheNames).toEqual(['other-site-v7', `workbox-precache-v2-${location.origin}/other/`])
  })

  it('goes to fareleaf.com when nothing is saved here', async () => {
    const go = vi.fn()
    await start(BASE, go)
    expect(go).toHaveBeenCalledWith('https://fareleaf.com/')
    expect(unregistered).toEqual([SCOPE])
  })

  it('stays, offers a backup and keeps the data when reports are saved here', async () => {
    await saveReport(SAMPLE_REPORT)
    const go = vi.fn()
    await start(BASE, go)
    expect(go).not.toHaveBeenCalled()
    expect(document.getElementById('message')!.textContent).toContain('1 report saved')
    expect(document.getElementById('backup')!.hidden).toBe(false)
    expect(await listReports()).toHaveLength(1)
  })
})
