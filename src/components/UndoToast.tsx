import { useEffect, useRef, useState } from 'react'
import Icon from './icons'

export interface Toast {
  /** Set by App when shown, so the same message twice is still a new toast. */
  id?: number
  message: string
  /** One action beside the message, such as Undo. */
  action?: { label: string; run: () => Promise<void> | void }
}

/**
 * How long a toast stays. Long enough to read a short line and reach the
 * button; an Undo that has gone is not lost data, only a delete that stands.
 */
export const TOAST_MS = 7000

/**
 * A short note at the foot of the screen after something happened, with at
 * most one action. Deleting a report or an expense asks nothing first and
 * offers Undo here instead: a question before every delete trains people to
 * press OK without reading, while Undo puts the decision after they can see
 * what went.
 */
export default function UndoToast({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    setBusy(false)
    setFailed(false)
    const timer = setTimeout(() => closeRef.current(), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast.id])

  const run = async () => {
    if (!toast.action || busy) return
    setBusy(true)
    try {
      await toast.action.run()
      closeRef.current()
    } catch {
      setBusy(false)
      setFailed(true)
    }
  }

  return (
    // A status, not an alert: it reports what just happened at the person's
    // own request, and interrupts nothing.
    <div className="undo-toast" role="status">
      <span>{failed ? `Couldn't ${toast.action?.label.toLowerCase() ?? 'finish'} — try again.` : toast.message}</span>
      {toast.action && (
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => void run()}>
          {toast.action.label}
        </button>
      )}
      <button type="button" className="icon-btn" aria-label="Dismiss" onClick={onClose}>
        <Icon name="close" size={16} />
      </button>
    </div>
  )
}
