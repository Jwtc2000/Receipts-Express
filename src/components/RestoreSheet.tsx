import { useId } from 'react'
import type { BackupPlan } from '../backup'
import { useModal } from '../hooks/useModal'
import Icon from './icons'

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

export interface RestoreLine {
  text: string
  /** 'warn' for something that will be lost or replaced, 'info' for the rest. */
  tone: 'warn' | 'info'
}

/**
 * What a restore of this file would do, in the words the restore prompt shows.
 * Every repair the restore makes to an old value (BackupPlan.counts) gets a
 * line here, so nothing is changed without the person being told first.
 */
export function restoreSummary(plan: BackupPlan): { taken: string; holds: string; lines: RestoreLine[] } {
  const { reports, expenses, overwrites, missingImages, skippedExpenses, unreadableAmounts, clearedAllowances } =
    plan.counts
  const exported = plan.exportedAt ? new Date(plan.exportedAt) : null
  const taken =
    exported && !Number.isNaN(exported.getTime())
      ? `Taken ${exported.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
      : 'No export date recorded'
  const holds = `It holds ${reports} ${plural(reports, 'report', 'reports')} and ${expenses} ${plural(expenses, 'expense', 'expenses')}.`
  const lines: RestoreLine[] = []
  lines.push(
    overwrites > 0
      ? {
          text: `${overwrites} ${plural(overwrites, 'record', 'records')} already on this device will be replaced by the copy in the backup, even where this device's copy is newer. That can't be undone.`,
          tone: 'warn',
        }
      : { text: 'No report or expense already on this device will be replaced.', tone: 'info' },
  )
  if (missingImages > 0) {
    lines.push({
      text: `${missingImages} receipt ${plural(missingImages, 'page', 'pages')} the expenses refer to ${plural(missingImages, 'is', 'are')} not in this file, so ${plural(missingImages, 'it', 'they')} will be missing after the restore.`,
      tone: 'warn',
    })
  }
  // Both come only from files written by older versions; see backup.ts.
  if (skippedExpenses > 0) {
    lines.push({
      text: `${skippedExpenses} ${plural(skippedExpenses, 'expense', 'expenses')} in this file ${plural(skippedExpenses, 'belongs', 'belong')} to a report the file doesn't have, so ${plural(skippedExpenses, 'it', 'they')} will be left out. The app had no way to show ${plural(skippedExpenses, 'it', 'them')}.`,
      tone: 'warn',
    })
  }
  if (unreadableAmounts > 0) {
    lines.push({
      text: `${unreadableAmounts} ${plural(unreadableAmounts, 'expense has an amount', 'expenses have amounts')} this file couldn't hold, so ${plural(unreadableAmounts, 'it', 'they')} will be restored as 0. Check ${plural(unreadableAmounts, 'it', 'them')} after the restore.`,
      tone: 'warn',
    })
  }
  if (clearedAllowances > 0) {
    lines.push({
      text: `${clearedAllowances} ${plural(clearedAllowances, 'report has a daily meal allowance', 'reports have daily meal allowances')} this file couldn't hold, so ${plural(clearedAllowances, 'it', 'they')} will be restored with none. Set ${plural(clearedAllowances, 'it', 'them')} again in the report menu.`,
      tone: 'warn',
    })
  }
  // The profile is not one of those records: it has no id to match on, and
  // the backup's copy simply takes the place of this device's.
  if (plan.profile) {
    lines.push({
      text: 'The name, employee ID, cost center and project numbers saved on this device will be replaced by the ones in the backup.',
      tone: 'info',
    })
  }
  return { taken, holds, lines }
}

interface Props {
  plan: BackupPlan
  onRestore: () => void
  onCancel: () => void
}

/**
 * The restore prompt. It used to be the browser's confirm box: a wall of plain
 * text with OK and Cancel, where the one line that mattered (records on this
 * device will be replaced) looked like the rest. Cancel comes first, so it is
 * where focus lands and what Enter does, as a restore can't be undone.
 */
export default function RestoreSheet({ plan, onRestore, onCancel }: Props) {
  const ref = useModal<HTMLDivElement>(true, onCancel)
  const titleId = useId()
  const { taken, holds, lines } = restoreSummary(plan)
  const replaces = plan.counts.overwrites > 0
  return (
    <div className="restore-backdrop" onClick={onCancel}>
      <div
        ref={ref}
        className="restore-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId}>Restore this backup?</h2>
        <p className="muted">{taken}</p>
        <p className="restore-holds">{holds}</p>
        <ul className="restore-lines">
          {lines.map((line) => (
            <li key={line.text} className={line.tone}>
              {line.tone === 'warn' && <Icon name="warning" size={16} />}
              <span>{line.text}</span>
            </li>
          ))}
        </ul>
        <div className="restore-actions">
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={`btn primary${replaces ? ' danger-fill' : ''}`} onClick={onRestore}>
            {replaces ? 'Replace and restore' : 'Restore'}
          </button>
        </div>
      </div>
    </div>
  )
}
