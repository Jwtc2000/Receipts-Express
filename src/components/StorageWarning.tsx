import { useEffect, useState } from 'react'
import { BACKED_UP_EVENT, BackupTooLargeError, backupResult, exportBackup, lastBackupAt } from '../backup'
import { listAllExpenses } from '../db'
import { isInstalled } from '../welcome'

const SNOOZE_KEY = 'br.storageWarningDismissedAt'
// Matches WARNING_SNOOZE_MS in src/backup.ts. The week this reminder is about
// is the limit: anything longer would span two of them, and receipts could be
// cleared without the reminder ever reappearing. A backup counts the same as
// "Not now", because receipts added after it are not in it.
const QUIET_MS = 5 * 24 * 60 * 60 * 1000

// How often to re-check while there is still nothing to lose. The gate below
// needs receipts to exist, and on a first visit that only becomes true partway
// through the session — which is exactly the session where the reminder
// matters most, since a brand-new user has no backup at all. Polling
// is what notices: IndexedDB fires no change events, and this banner is
// mounted beside App rather than inside it, so it can't watch report state.
// The poll stops for good the first time the count is non-zero.
const RECHECK_MS = 30 * 1000

/**
 * Safari, and every browser on iPhone and iPad, is WebKit. Only WebKit deletes
 * a site's saved data for not being visited; other browsers clear it only when
 * the device runs short of space, which the Backup card covers.
 */
function isWebKit(): boolean {
  return navigator.vendor.startsWith('Apple')
}

function quiet(): boolean {
  // localStorage can throw when site data is blocked. Treat that as not
  // quiet, so the reminder is still shown rather than the check failing.
  try {
    const latest = Math.max(Number(localStorage.getItem(SNOOZE_KEY)) || 0, lastBackupAt() ?? 0)
    return Date.now() - latest < QUIET_MS
  } catch {
    return false
  }
}

/**
 * Fareleaf keeps everything in IndexedDB with no server copy, and WebKit's
 * tracking prevention deletes a site's script-written data after seven days of
 * browser use without a tap on the site. Home Screen and Dock apps are exempt
 * (webkit.org/blog/11338). So this reminder is only for someone in a WebKit
 * browser tab, with receipts saved and no backup in the last few days.
 *
 * navigator.storage.persist() being granted does not hide it: that protects
 * against clearing for space, and WebKit does not say it stops the seven-day
 * rule (bugs.webkit.org 209563).
 */
export default function StorageWarning() {
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setInterval> | undefined
    const stop = () => {
      if (timer !== undefined) clearInterval(timer)
      timer = undefined
    }

    // Always ask for durable storage; the browser grants it silently when it
    // will (installed apps usually get it).
    void navigator.storage?.persist?.().catch(() => false)

    const checkForData = async () => {
      // An advisory check. If storage cannot be read it says nothing, rather
      // than raising the global "your change may not have been saved" toast
      // over a change the user never made.
      let expenses
      try {
        expenses = await listAllExpenses()
      } catch {
        return
      }
      if (cancelled || expenses.length === 0) return
      stop()
      // Asked again here: a backup may have been restored or made meanwhile.
      if (!quiet()) setShow(true)
    }

    if (isWebKit() && !isInstalled() && !quiet()) {
      // Nothing saved yet is no reason to stop: a first-time user scans their
      // first receipt minutes after this ran.
      timer = setInterval(() => void checkForData(), RECHECK_MS)
      void checkForData()
    }

    const onBackedUp = () => {
      stop()
      setShow(false)
    }
    window.addEventListener(BACKED_UP_EVENT, onBackedUp)
    return () => {
      cancelled = true
      stop()
      window.removeEventListener(BACKED_UP_EVENT, onBackedUp)
    }
  }, [])

  // The browser only says it was handed the file, not that it was kept, so the
  // person is asked to look rather than told it is safe.
  if (done) {
    return (
      <section className="storage-warning" aria-label="Backup">
        <div className="storage-warning-body">
          <p role="status">{done}</p>
        </div>
        <button type="button" className="btn ghost small" onClick={() => setDone(null)}>
          Done
        </button>
      </section>
    )
  }

  if (!show) return null

  const dismiss = () => {
    try {
      localStorage.setItem(SNOOZE_KEY, String(Date.now()))
    } catch {
      // Blocked storage: the reminder still hides for this session.
    }
    setShow(false)
  }

  const backUp = async () => {
    setBusy(true)
    setNote('')
    try {
      const handedOver = await exportBackup()
      const result = handedOver && backupResult(handedOver)
      // With a photo missing from the file, the reminder stays and names it.
      if (result && result.ok) setDone(result.text)
      else setNote(result ? result.text : 'Backup cancelled')
    } catch (err) {
      setNote(err instanceof BackupTooLargeError ? err.message : 'Backup failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="storage-warning" aria-labelledby="storage-warning-title">
      <div className="storage-warning-body">
        <strong id="storage-warning-title">Save a copy of your receipts</strong>
        {/* The Home Screen app is worth having, but it does not share storage
            with the tab, so sending someone there without the backup step
            would show them an empty app. */}
        <p>
          This browser can clear Fareleaf's saved data if you don't open it for about a week. A
          backup file keeps a copy. The Home Screen app isn't cleared that way, but it starts empty,
          so restore your backup there.
        </p>
        <p role="status">{note}</p>
      </div>
      <div className="storage-warning-actions">
        <button type="button" className="btn primary small" onClick={() => void backUp()} disabled={busy}>
          {busy ? 'Working…' : 'Back up now'}
        </button>
        <button type="button" className="btn ghost small" onClick={dismiss}>
          Not now
        </button>
      </div>
    </section>
  )
}
