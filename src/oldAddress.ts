import './oldAddress.css'
import { backupResult, exportBackup } from './backup'
import { listReports } from './db'

// The page left at the app's first address, on GitHub Pages. It sends people
// to fareleaf.com. Browsers keep stored data per address, so someone who still
// has reports here is offered a backup first instead: nothing else can reach
// them. Nothing stored here is ever deleted.

const NEW_ADDRESS = 'https://fareleaf.com/'

/** The app's own caches. Other sites of the same account share this storage. */
const APP_CACHES = ['docs-pages', 'webfonts', 'tesseract-engine', 'pdfjs-engine']

/** Where a page of the old address is now. */
export function newAddressFor(path: string, base: string): string {
  const page = path.startsWith(base) ? path.slice(base.length) : ''
  // Anything else was a screen of the app itself.
  return /^(?:docs\/[\w-]+\.html|LICENSE\.txt|THIRD_PARTY_NOTICES\.md)$/.test(page) ? NEW_ADDRESS + page : NEW_ADDRESS
}

/** Remove the installed app's files, so this address opens this page from now on. */
export async function removeInstalledApp(base: string): Promise<void> {
  const scope = new URL(base, location.href).href
  const registrations = (await navigator.serviceWorker?.getRegistrations()) ?? []
  await Promise.all(registrations.filter((r) => r.scope === scope).map((r) => r.unregister()))
  if (!('caches' in window)) return
  const names = await caches.keys()
  const ours = names.filter((n) => APP_CACHES.includes(n) || (n.startsWith('workbox-') && n.endsWith(scope)))
  await Promise.all(ours.map((n) => caches.delete(n)))
}

function offerBackup(message: string): void {
  const result = document.getElementById('result')!
  document.getElementById('message')!.textContent = message
  document.getElementById('backup')!.hidden = false
  document.getElementById('back-up')!.addEventListener('click', async () => {
    result.textContent = 'Working…'
    try {
      const done = await exportBackup()
      result.textContent = done ? backupResult(done).text : 'Backup cancelled'
    } catch (err) {
      result.textContent = err instanceof Error && err.message ? err.message : 'Backup failed'
    }
  })
}

export async function start(base: string, go: (url: string) => void): Promise<void> {
  const target = newAddressFor(location.pathname, base)
  if (target !== NEW_ADDRESS) return go(target)

  let reports: number
  try {
    reports = (await listReports()).length
  } catch {
    offerBackup(
      "Fareleaf is now at fareleaf.com. This browser couldn't check for reports saved at this address. " +
        'If you had any here, reload this page to try again, or back up now and restore the file at fareleaf.com.',
    )
    return
  }
  // Only tidying up: it must not keep anyone from the new address.
  await Promise.race([removeInstalledApp(base).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3000))])
  if (reports === 0) return go(target)
  offerBackup(
    `Fareleaf is now at fareleaf.com. You still have ${reports} ${reports === 1 ? 'report' : 'reports'} saved at this ` +
      'address. Back up now, then restore the file at fareleaf.com. Nothing here is deleted.',
  )
}

if (import.meta.env.MODE !== 'test') void start(import.meta.env.BASE_URL, (url) => location.replace(url))
