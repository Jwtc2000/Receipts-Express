import { useEffect, useState } from 'react'
import type { Expense, Report } from '../types'
import { formatMoney, formatShortDate, formatTime, sortExpensesByDate } from '../types'
import { listAllExpenses, listReports } from '../db'
import { itemDoubts, type BatchItem, type BatchState } from '../batch'
import Icon from './icons'
import { HeaderPlanes } from './decorative'

interface Props {
  batch: BatchState
  onBack: () => void
  onStop: () => void
  /** Read the files still waiting. */
  onResume: () => void
  onOpenReport: (reportId: string) => void
  onOpenExpense: (reportId: string, expenseId: string) => void
  /** Take everything this batch added back out. */
  onUndo: (expenseIds: string[]) => void
}

interface Row {
  item: BatchItem
  expense: Expense
  doubts: string[]
}

const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`

/** Many receipts being added together: progress while they are read, then what was added and what to check. */
export default function ImportScreen({ batch, onBack, onStop, onResume, onOpenReport, onOpenExpense, onUndo }: Props) {
  const { items, running } = batch
  const [stored, setStored] = useState<{ reports: Report[]; expenses: Expense[] } | null>(null)

  // Read again after every receipt, and on coming back from correcting one.
  const settled = items.filter((it) => it.status !== 'waiting' && it.status !== 'reading').length
  useEffect(() => {
    let cancelled = false
    void Promise.all([listReports(), listAllExpenses()]).then(
      ([reports, expenses]) => !cancelled && setStored({ reports, expenses }),
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [settled, running])

  const reports = new Map(stored?.reports.map((r) => [r.id, r]))
  const byId = new Map(stored?.expenses.map((e) => [e.id, e]))
  const rowOf = (item: BatchItem): Row | null => {
    const expense = item.expenseId ? byId.get(item.expenseId) : undefined
    if (!expense) return null
    const report = reports.get(expense.reportId)
    return { item, expense, doubts: item.status === 'added' ? itemDoubts(item, expense, report, stored!.expenses) : [] }
  }
  const found = (status: BatchItem['status']) =>
    items.filter((it) => it.status === status).flatMap((it) => rowOf(it) ?? [])
  const inOrder = (rows: Row[]) =>
    sortExpensesByDate(rows.map((r) => r.expense)).map((e) => rows.find((r) => r.expense === e)!)

  // Without an expense any more, a receipt was deleted from its own screen.
  const added = inOrder(found('added'))
  const toCheck = added.filter((r) => r.doubts.length > 0)
  const fine = added.filter((r) => r.doubts.length === 0)
  const already = found('already')
  const failed = items.filter((it) => it.status === 'failed')
  const waiting = items.filter((it) => it.status === 'waiting').length
  const addedTo = [...new Set(added.map((r) => r.expense.reportId))].flatMap((id) => reports.get(id) ?? [])
  const currencies = [...new Set(added.map((r) => r.expense.currency))]

  const row = ({ item, expense, doubts }: Row) => (
    <li key={item.key} className="report-card">
      <button
        type="button"
        className="report-card-main"
        disabled={running}
        onClick={() => onOpenExpense(expense.reportId, expense.id)}
      >
        <span className="report-card-text">
          <h3>{expense.title || expense.merchant || 'Untitled expense'}</h3>
          <p className="muted">
            {[
              expense.date && formatShortDate(expense.date),
              formatTime(expense.time),
              addedTo.length > 1 || item.status === 'already' ? reports.get(expense.reportId)?.name : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {doubts.length > 0 && (
            <span className="expense-flags">
              {doubts.map((d) => (
                <span key={d} className="flag">
                  {d}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="report-total">{formatMoney(expense.amount, expense.currency)}</span>
      </button>
    </li>
  )

  const section = (title: string, rows: Row[], hint?: string) =>
    rows.length > 0 && (
      <section className="import-section">
        <div className="list-heading">
          <h2>
            {title} <span className="muted">({rows.length})</span>
          </h2>
        </div>
        {hint && <p className="muted import-hint">{hint}</p>}
        <ul className="report-list">{rows.map(row)}</ul>
      </section>
    )

  const at = Math.min(settled + 1, items.length)

  return (
    <>
      <header className="topbar">
        <HeaderPlanes />
        <button className="icon-btn" onClick={onBack} aria-label="Back">
          <Icon name="chevron-left" size={22} />
        </button>
        <h1>Add receipts</h1>
      </header>

      <main className="content import">
        {running ? (
          <section className="import-progress">
            <p className="import-count" role="status">
              Reading receipt {at} of {items.length}…
            </p>
            <progress
              aria-label="Receipts read"
              max={items.length}
              value={Math.min(items.length, settled + batch.pct / 100)}
            />
            <p className="muted">
              Keep the app open. Receipts are read on this device, and each one is saved as soon as it's read.
            </p>
            <button type="button" className="btn ghost small" onClick={onStop}>
              Stop
            </button>
          </section>
        ) : (
          <section className="import-done">
            <h2 role="status">
              {added.length > 0 ? `${plural(added.length, 'receipt')} added` : 'No receipts added'}
            </h2>
            {batch.problem && (
              <div className="scan-banner warn" role="alert">
                {batch.problem}
              </div>
            )}
            {added.length > 0 && (
              <p className="muted">
                Filed by the date on each receipt. Amounts are in {currencies.join(' and ')}. Check them against the
                receipts before you export.
              </p>
            )}
            {addedTo.map((report) => (
              <button
                key={report.id}
                type="button"
                className="btn primary import-open"
                onClick={() => onOpenReport(report.id)}
              >
                Open {report.name}
              </button>
            ))}
            {waiting > 0 && (
              <button type="button" className="btn ghost" onClick={onResume}>
                {added.length > 0 ? `Add the other ${waiting}` : `Try again (${plural(waiting, 'receipt')})`}
              </button>
            )}
          </section>
        )}

        {section('To check', toCheck, 'Tap one to compare it with its photo.')}
        {failed.length > 0 && (
          <section className="import-section">
            <div className="list-heading">
              <h2>
                Not added <span className="muted">({failed.length})</span>
              </h2>
            </div>
            <ul className="report-list">
              {failed.map((it) => (
                <li key={it.key} className="report-card import-failed">
                  <h3>{it.fileName || `File ${it.key + 1}`}</h3>
                  <p className="muted">{it.message}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
        {section('Skipped, already in the app', already, 'These are the same pictures as receipts you already have.')}
        {section(toCheck.length > 0 ? 'Everything else' : 'Added', fine)}

        {!running && added.length > 0 && (
          <p className="center">
            <button type="button" className="btn ghost small" onClick={() => onUndo(added.map((r) => r.expense.id))}>
              Remove {added.length === 1 ? 'it' : `all ${added.length}`} again
            </button>
          </p>
        )}
      </main>
    </>
  )
}
