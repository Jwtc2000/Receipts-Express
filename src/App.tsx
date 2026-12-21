import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import ReportList from './components/ReportList'
import ReportView from './components/ReportView'
import ExpenseEditor from './components/ExpenseEditor'
import UndoToast, { type Toast } from './components/UndoToast'
import { prefersReducedMotion } from './hooks/usePresence'
import { DEPTH, hashForView, parentView, sameView, viewFromHash, type View } from './navigation'
import { confirmDiscard, hasUnsavedWork, isDiscardConfirmed } from './unsavedWork'

export type { View } from './navigation'

type StartViewTransition = (update: () => void) => { finished: Promise<void> }
let latestTransition: { finished: Promise<void> } | null = null

/** What the app keeps in each history entry it makes: its place in the app's own stack. */
interface EntryState {
  rxIndex: number
}

const DISCARD_MESSAGE = 'Discard this expense? Your typed details and photo will be lost.'

function urlFor(view: View): string {
  return `${window.location.pathname}${window.location.search}${hashForView(view)}`
}

/**
 * The screens leading to one opened straight from its address, so Back from
 * a reloaded expense goes to its report and then home, as it would have.
 */
function stackFor(view: View): View[] {
  const stack: View[] = [view]
  for (let v = view; v.name !== 'reports'; ) {
    v = parentView(v)
    stack.unshift(v)
  }
  return stack
}

export default function App() {
  const [view, setViewState] = useState<View>(() => viewFromHash(window.location.hash))
  const viewRef = useRef(view)
  // The app's own picture of the history entries it made, and which is current.
  const entries = useRef<View[]>([])
  const index = useRef(0)
  const [toast, setToast] = useState<Toast | null>(null)
  // Bumped when an Undo puts records back, so the screen showing reads them again.
  const [dataVersion, setDataVersion] = useState(0)
  // A new editor is a new component: "Save and scan next" opens a fresh one.
  const [editorKey, setEditorKey] = useState(0)
  // A receipt picked from the camera before its editor was showing, and the
  // editor it is for.
  const [pending, setPending] = useState<{ file: File; forKey: number } | null>(null)
  const scanInput = useRef<HTMLInputElement>(null)
  const scanForKey = useRef(0)

  // Screens change through the browser's View Transitions where it has them:
  // the old screen and the new one are snapshots the browser animates, so the
  // header stays put while the content slides (see ::view-transition in
  // styles.css). Without it, or with reduced motion asked for, the screen
  // swaps at once as it always has.
  const show = useCallback((next: View, afterUpdate?: () => void) => {
    const previous = viewRef.current
    viewRef.current = next
    const apply = () => {
      setViewState(next)
      afterUpdate?.()
    }
    const start = (document as Document & { startViewTransition?: StartViewTransition }).startViewTransition
    if (!start || prefersReducedMotion() || sameView(previous, next)) {
      apply()
      return
    }
    const root = document.documentElement
    root.dataset.nav = DEPTH[next.name] < DEPTH[previous.name] ? 'back' : 'forward'
    const transition = start.call(document, () => flushSync(apply))
    latestTransition = transition
    // A second tap before the first slide ends skips the first; only the
    // latest one may clear the direction it set.
    void transition.finished.finally(() => {
      if (latestTransition === transition) delete root.dataset.nav
    })
  }, [])

  // The entries for the screen the app opened on, home first.
  useEffect(() => {
    const saved = window.history.state as EntryState | null
    if (saved && typeof saved.rxIndex === 'number') {
      // A reload (an update, or the browser's own): the entries before and
      // after this one are already in the history. Pushing home and its
      // children again put a copy of them on top at every reload, so Back
      // had to be pressed once more for each. Their screens are read back
      // from their addresses when Back or Forward reaches them.
      entries.current = []
      entries.current[saved.rxIndex] = viewRef.current
      index.current = saved.rxIndex
      return
    }
    const stack = stackFor(viewRef.current)
    entries.current = stack
    index.current = stack.length - 1
    stack.forEach((v, i) => {
      const state: EntryState = { rxIndex: i }
      if (i === 0) window.history.replaceState(state, '', urlFor(v))
      else window.history.pushState(state, '', urlFor(v))
    })
  }, [])

  // Back and Forward, from the browser or the system.
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const state = event.state as EntryState | null
      const current = viewRef.current
      let nextIndex: number
      let next: View
      if (state && typeof state.rxIndex === 'number' && entries.current[state.rxIndex]) {
        nextIndex = state.rxIndex
        next = entries.current[nextIndex]
      } else if (state && typeof state.rxIndex === 'number') {
        // An entry made before a reload: its screen is in its address.
        nextIndex = state.rxIndex
        next = viewFromHash(window.location.hash)
        entries.current[nextIndex] = next
      } else {
        // An address typed or pasted into the bar: a new entry after this one.
        nextIndex = index.current + 1
        next = viewFromHash(window.location.hash)
        entries.current = [...entries.current.slice(0, nextIndex), next]
        window.history.replaceState({ rxIndex: nextIndex } satisfies EntryState, '', urlFor(next))
      }
      // Leaving an expense with unsaved changes asks first, as the editor's own
      // Back button does. Staying puts this screen back on top of the history.
      if (current.name === 'expense' && !sameView(current, next) && hasUnsavedWork() && !isDiscardConfirmed()) {
        if (!window.confirm(DISCARD_MESSAGE)) {
          index.current = nextIndex + 1
          entries.current = [...entries.current.slice(0, index.current), current]
          window.history.pushState({ rxIndex: index.current } satisfies EntryState, '', urlFor(current))
          return
        }
        confirmDiscard()
      }
      index.current = nextIndex
      show(next)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [show])

  /** Open a screen one level in, as a new history entry. */
  const go = useCallback(
    (next: View) => {
      index.current += 1
      entries.current = [...entries.current.slice(0, index.current), next]
      window.history.pushState({ rxIndex: index.current } satisfies EntryState, '', urlFor(next))
      show(next)
    },
    [show],
  )

  /**
   * Come back out to `target` (by default the screen above this one). When the
   * entry before this one is that screen, it is the browser's own Back, so the
   * history stays as the person would expect; otherwise this entry becomes it.
   */
  const up = useCallback(
    (target?: View) => {
      const to = target ?? parentView(viewRef.current)
      const before = entries.current[index.current - 1]
      if (index.current > 0 && sameView(before, to)) {
        // Already answered by the screen that asked to leave.
        confirmDiscard()
        window.history.back()
        return
      }
      entries.current[index.current] = to
      window.history.replaceState({ rxIndex: index.current } satisfies EntryState, '', urlFor(to))
      show(to)
    },
    [show],
  )

  /** Swap this screen for another without a history entry of its own. */
  const replace = useCallback(
    (next: View, afterUpdate?: () => void) => {
      entries.current[index.current] = next
      window.history.replaceState({ rxIndex: index.current } satisfies EntryState, '', urlFor(next))
      show(next, afterUpdate)
    },
    [show],
  )

  /**
   * Open the camera for a receipt. Called straight from a tap, because a
   * browser opens a file picker only in answer to one; the picked file goes
   * to the editor that is showing when it arrives (see `pending`).
   */
  const openCamera = useCallback((forKey: number) => {
    scanForKey.current = forKey
    scanInput.current?.click()
  }, [])

  const notify = useCallback((next: Toast) => setToast({ ...next, id: Date.now() }), [])
  /** A toast whose action is an Undo: once it has run, the screen reloads its records. */
  const notifyUndo = useCallback(
    (message: string, undo: () => Promise<void>) =>
      notify({
        message,
        action: {
          label: 'Undo',
          run: async () => {
            await undo()
            setDataVersion((v) => v + 1)
          },
        },
      }),
    [notify],
  )

  const startScanFromHome = () => {
    const key = editorKey + 1
    openCamera(key)
  }

  const onScanPicked = (file: File | undefined) => {
    if (!file) return
    const forKey = scanForKey.current
    setPending({ file, forKey })
    // From the home screen, the editor opens once there is a receipt to put
    // in it; cancelling the camera leaves the home screen as it was.
    if (viewRef.current.name !== 'expense') {
      setEditorKey(forKey)
      go({ name: 'expense' })
    }
  }

  return (
    <div className="app">
      <input
        ref={scanInput}
        type="file"
        accept="image/*,application/pdf"
        capture="environment"
        hidden
        data-testid="scan-input"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          onScanPicked(file)
        }}
      />
      {view.name === 'reports' && (
        <ReportList
          key={dataVersion}
          onOpenReport={(reportId) => go({ name: 'report', reportId })}
          onEditExpense={(reportId, expenseId) => go({ name: 'expense', reportId, expenseId })}
          onScan={startScanFromHome}
        />
      )}
      {view.name === 'report' && (
        <ReportView
          key={`${view.reportId}:${dataVersion}`}
          reportId={view.reportId}
          onBack={() => up({ name: 'reports' })}
          onAddExpense={() => {
            setEditorKey((k) => k + 1)
            go({ name: 'expense', reportId: view.reportId })
          }}
          onEditExpense={(expenseId) => {
            setEditorKey((k) => k + 1)
            go({ name: 'expense', reportId: view.reportId, expenseId })
          }}
          onDeleted={(message, undo) => {
            up({ name: 'reports' })
            notifyUndo(message, undo)
          }}
        />
      )}
      {view.name === 'expense' && (
        <ExpenseEditor
          key={editorKey}
          reportId={view.reportId}
          expenseId={view.expenseId}
          initialFile={pending && pending.forKey === editorKey ? pending.file : null}
          onInitialFileTaken={() => setPending(null)}
          onDone={(savedTo) => {
            // An expense started from the home screen goes back there, and
            // says which report it went into.
            if (!view.reportId && savedTo) {
              up({ name: 'reports' })
              notify({
                message: `Added to ${savedTo.name}`,
                action: { label: 'Open', run: async () => go({ name: 'report', reportId: savedTo.id }) },
              })
              return
            }
            up(savedTo ? { name: 'report', reportId: savedTo.id } : undefined)
          }}
          // The camera opens on the tap itself, while the save runs: a browser
          // opens a picker only in answer to a tap, not after an await.
          onScanNext={() => openCamera(editorKey + 1)}
          onSavedScanNext={(savedTo) => {
            const key = editorKey + 1
            replace({ name: 'expense', reportId: view.reportId ? savedTo.id : undefined }, () => setEditorKey(key))
            notify({ message: `Saved to ${savedTo.name}. Ready for the next receipt.` })
          }}
          onDeleted={(reportId, message, undo) => {
            up({ name: 'report', reportId })
            notifyUndo(message, undo)
          }}
        />
      )}
      {toast && <UndoToast toast={toast} onClose={() => setToast(null)} />}
    </div>
  )
}
