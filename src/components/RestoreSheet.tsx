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
  const inFile = `${reports} ${plural(reports, 'report', 'reports')} and ${expenses} ${plural(expenses, 'expense', 'expenses')}`
  const holds = plan.damage
    ? `This file is damaged. ${inFile} can be brought back from it.`
    : `It holds ${inFile}.`
  const lines: RestoreLine[] = damageLines(plan)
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
      text: `${missingImages} receipt ${plural(missingImages, 'page', 'pages')} the expenses refer to ${plural(missingImages, 'is', 'are')} not in this file${plan.damage ? ", or can't be read" : ''}, so ${plural(missingImages, 'it', 'they')} will be missing after the restore.`,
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
  // With this much to say, what is lost goes above the rest.
  if (plan.damage) lines.sort((a, b) => Number(b.tone === 'warn') - Number(a.tone === 'warn'))
  return { taken, holds, lines }
}

/** "a", "a and b", "a, b and c". */
const inWords = (parts: string[]) =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`

const CUT_OFF = {
  reports: 'The file stops partway through its reports, so any other reports, and expenses and photos, are lost.',
  expenses:
    'The file stops partway through its expenses. Any after that point are lost, and there is no way to tell how many. So are the photos, which come after them.',
  images: 'The file stops partway through its photos. The reports and expenses come before the photos, so the cut lost none of those.',
}

/** Lines for a damaged file: what is lost, and what happens to the rest. */
function damageLines(plan: BackupPlan): RestoreLine[] {
  const d = plan.damage
  if (!d) return []
  const lines: RestoreLine[] = []
  const warn = (text: string) => lines.push({ text, tone: 'warn' })
  if (d.cutOffIn) warn(CUT_OFF[d.cutOffIn])
  const records = unreadableRecords(plan)
  if (records) warn(`At least ${records} in the file can't be read and will be left out.`)
  if (d.duplicates > 0) {
    warn(
      `${d.duplicates} ${plural(d.duplicates, 'record has', 'records have')} the same id as an earlier one in the file. Only the first of each is used.`,
    )
  }
  if (d.unownedImages > 0) {
    warn(
      `${d.unownedImages} ${plural(d.unownedImages, 'photo in the file belongs', 'photos in the file belong')} to no expense that can be read, so ${plural(d.unownedImages, 'it', 'they')} will be left out.`,
    )
  }
  if (d.profileLost) {
    warn("If the file held your name, employee ID, cost center and project numbers, they can't be read. The ones on this device stay as they are.")
  }
  if (d.regrouped > 0) {
    lines.push({
      text: `${d.regrouped} ${plural(d.regrouped, 'expense', 'expenses')} whose report can't be read will go into a new report called "Recovered expenses".`,
      tone: 'info',
    })
  }
  if (d.keptHere > 0) {
    lines.push({
      text: `${d.keptHere} ${plural(d.keptHere, 'expense', 'expenses')} already on this device will stay as ${plural(d.keptHere, 'it is', 'they are')}, because the file has lost ${plural(d.keptHere, 'its photo', 'their photos')}.`,
      tone: 'info',
    })
  }
  return lines
}

function unreadableRecords(plan: BackupPlan): string {
  const { unreadableReports: r, unreadableExpenses: e } = plan.damage!
  return inWords([
    ...(r > 0 ? [`${r} ${plural(r, 'report', 'reports')}`] : []),
    ...(e > 0 ? [`${e} ${plural(e, 'expense', 'expenses')}`] : []),
  ])
}

/** What a restore from a damaged file did not bring back, for the note left afterwards. */
export function notRecovered(plan: BackupPlan): string {
  const d = plan.damage!
  const { missingImages } = plan.counts
  const records = unreadableRecords(plan)
  const parts = [
    ...(d.cutOffIn === 'reports' || d.cutOffIn === 'expenses' ? ['anything after the point where the file stops'] : []),
    ...(records ? [`at least ${records}`] : []),
    ...(missingImages > 0 ? [`${missingImages} receipt ${plural(missingImages, 'photo', 'photos')}`] : []),
    ...(d.unownedImages > 0
      ? [`${d.unownedImages} ${plural(d.unownedImages, 'photo', 'photos')} with no readable expense`]
      : []),
    ...(d.profileLost ? ['any profile it held'] : []),
  ]
  const lost = parts.length > 0 ? `Not recovered: ${inWords(parts)}. ` : ''
  return `${lost}Check the amounts against your receipts, and keep the file.`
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
        <h2 id={titleId}>{plan.damage ? 'Restore what can be read?' : 'Restore this backup?'}</h2>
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
