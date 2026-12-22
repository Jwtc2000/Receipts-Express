import { useCallback, useEffect, useRef, useState } from 'react'
import { newBatch, runBatch, type BatchState } from '../batch'
import { isDiscardConfirmed, noteEdit, setHasUnsavedWork } from '../unsavedWork'

/** Keep the screen on while receipts are read: a phone that locks itself pauses the page. */
async function keepAwake(signal: AbortSignal): Promise<void> {
  let lock: WakeLockSentinel | null = null
  const request = async () => {
    // Not every browser has it, and it is refused in low power mode. Reading
    // then pauses while the phone is locked, and carries on after.
    if (signal.aborted || document.visibilityState !== 'visible') return
    const got = await navigator.wakeLock?.request('screen').catch(() => null)
    if (signal.aborted) void got?.release()
    else lock = got ?? null
  }
  // The browser takes the lock back whenever the page is hidden.
  const onVisible = () => void request()
  document.addEventListener('visibilitychange', onVisible)
  signal.addEventListener('abort', () => {
    document.removeEventListener('visibilitychange', onVisible)
    void lock?.release()
  })
  await request()
}

export interface Batch {
  state: BatchState | null
  start: (files: File[], reportId?: string) => void
  /** Read the files still waiting after a stop. */
  resume: () => void
  stop: () => void
  /** The person has opened this expense from the list. */
  markSeen: (expenseId: string) => void
}

/** The receipts being added together, kept above the screens so opening one and coming back keeps the list. */
export function useBatch(): Batch {
  const [state, setState] = useState<BatchState | null>(null)
  const latest = useRef<BatchState | null>(null)
  const files = useRef(new Map<number, File>())
  const abort = useRef<AbortController | null>(null)

  const apply = useCallback((next: BatchState) => {
    latest.current = next
    setState(next)
  }, [])

  const run = useCallback(
    (batch: BatchState) => {
      const controller = new AbortController()
      const ended = new AbortController()
      abort.current = controller
      // The update banner asks before it reloads over this, as over a draft.
      setHasUnsavedWork(true)
      noteEdit()
      const onBeforeUnload = (e: BeforeUnloadEvent) => {
        if (isDiscardConfirmed()) return
        e.preventDefault()
        e.returnValue = ''
      }
      window.addEventListener('beforeunload', onBeforeUnload)
      void keepAwake(ended.signal)
      const mine = files.current
      void runBatch(batch, mine, (next) => files.current === mine && apply(next), controller.signal).finally(() => {
        ended.abort()
        window.removeEventListener('beforeunload', onBeforeUnload)
        // Not when another run has started since.
        if (abort.current === controller) setHasUnsavedWork(false)
      })
    },
    [apply],
  )

  const start = useCallback(
    (picked: File[], reportId?: string) => {
      abort.current?.abort()
      files.current = new Map(picked.map((file, key) => [key, file]))
      run(newBatch(picked, reportId))
    },
    [run],
  )
  const resume = useCallback(() => {
    if (latest.current && !latest.current.running) run(latest.current)
  }, [run])
  const stop = useCallback(() => abort.current?.abort(), [])
  const markSeen = useCallback(
    (expenseId: string) => {
      const now = latest.current
      if (now) apply({ ...now, items: now.items.map((it) => (it.expenseId === expenseId ? { ...it, seen: true } : it)) })
    },
    [apply],
  )

  useEffect(() => () => abort.current?.abort(), [])

  return { state, start, resume, stop, markSeen }
}
