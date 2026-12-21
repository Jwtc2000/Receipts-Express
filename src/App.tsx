import { useState } from 'react'
import { flushSync } from 'react-dom'
import ReportList from './components/ReportList'
import ReportView from './components/ReportView'
import ExpenseEditor from './components/ExpenseEditor'
import { prefersReducedMotion } from './hooks/usePresence'

export type View =
  | { name: 'reports' }
  | { name: 'report'; reportId: string }
  | { name: 'expense'; reportId: string; expenseId?: string }

// How deep each screen sits, so a move can be told apart as going in (list to
// report to expense) or coming back out, and slide the matching way.
const DEPTH: Record<View['name'], number> = { reports: 0, report: 1, expense: 2 }

type StartViewTransition = (update: () => void) => { finished: Promise<void> }
let latestTransition: { finished: Promise<void> } | null = null

export default function App() {
  const [view, setViewState] = useState<View>({ name: 'reports' })

  // Screens change through the browser's View Transitions where it has them:
  // the old screen and the new one are snapshots the browser animates, so the
  // header stays put while the content slides (see ::view-transition in
  // styles.css). Without it, or with reduced motion asked for, the screen
  // swaps at once as it always has.
  const setView = (next: View) => {
    const start = (document as Document & { startViewTransition?: StartViewTransition })
      .startViewTransition
    if (!start || prefersReducedMotion()) {
      setViewState(next)
      return
    }
    const root = document.documentElement
    root.dataset.nav = DEPTH[next.name] < DEPTH[view.name] ? 'back' : 'forward'
    const transition = start.call(document, () => flushSync(() => setViewState(next)))
    latestTransition = transition
    // A second tap before the first slide ends skips the first; only the
    // latest one may clear the direction it set.
    void transition.finished.finally(() => {
      if (latestTransition === transition) delete root.dataset.nav
    })
  }

  return (
    <div className="app">
      {view.name === 'reports' && (
        <ReportList
          onOpenReport={(reportId) => setView({ name: 'report', reportId })}
          onEditExpense={(reportId, expenseId) => setView({ name: 'expense', reportId, expenseId })}
        />
      )}
      {view.name === 'report' && (
        <ReportView
          reportId={view.reportId}
          onBack={() => setView({ name: 'reports' })}
          onAddExpense={() => setView({ name: 'expense', reportId: view.reportId })}
          onEditExpense={(expenseId) =>
            setView({ name: 'expense', reportId: view.reportId, expenseId })
          }
        />
      )}
      {view.name === 'expense' && (
        <ExpenseEditor
          reportId={view.reportId}
          expenseId={view.expenseId}
          onDone={() => setView({ name: 'report', reportId: view.reportId })}
        />
      )}
    </div>
  )
}
