import type { Expense, Report } from './types'
import { compareIsoDates, daysBetween, isEntryDate, newId, todayIso, tripRange } from './types'
import { getProfile } from './profile'

/** The report picker's value for "make a new report for this receipt". */
export const NEW_REPORT = '__new__'

/**
 * A receipt dated this many days either side of a trip still belongs to it:
 * the taxi to the airport the evening before, the parking paid the day after.
 */
export const SLACK_DAYS = 2

/**
 * Which report a receipt scanned from the home screen goes into, by its date.
 * Filed reports are left alone. In order:
 *
 * 1. an open report whose trip (its dates, or its receipts' dates) covers the
 *    receipt's date, give or take SLACK_DAYS; the one that started last when
 *    trips overlap;
 * 2. an open report with no dates and no receipts yet, made in the last 30
 *    days: someone made it for this trip and hasn't added anything;
 * 3. a new report (NEW_REPORT).
 *
 * With no date on the receipt yet, today stands in for it.
 */
export function pickReportFor(reports: Report[], expenses: Expense[], date: string): string {
  const day = date && isEntryDate(date) ? date : todayIso()
  return tripCovering(reports, expenses, day) ?? waitingReport(reports, expenses) ?? NEW_REPORT
}

/** Rule 1 above: the open report whose trip covers `day`, if any. */
function tripCovering(reports: Report[], expenses: { reportId: string; date: string }[], day: string): string | null {
  const byReport = new Map<string, { date: string }[]>()
  for (const e of expenses) {
    const list = byReport.get(e.reportId)
    if (list) list.push(e)
    else byReport.set(e.reportId, [e])
  }
  let best: { id: string; start: string } | null = null
  for (const report of reports) {
    if (report.filedAt) continue
    const { start, end } = tripRange(report, byReport.get(report.id) ?? [])
    if (!start) continue
    const covers = daysBetween(start, day) >= -SLACK_DAYS && daysBetween(end || start, day) <= SLACK_DAYS
    if (covers && (!best || compareIsoDates(start, best.start) > 0)) best = { id: report.id, start }
  }
  return best?.id ?? null
}

/** Rule 2 above: a report made lately and still empty, if any. */
function waitingReport(reports: Report[], expenses: { reportId: string }[]): string | null {
  const monthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000
  const used = new Set(expenses.map((e) => e.reportId))
  const fresh = reports
    .filter((r) => !r.filedAt && !r.startDate && !r.endDate && !used.has(r.id) && r.createdAt >= monthAgo)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
  return fresh?.id ?? null
}

/**
 * Which report each of several receipts added together goes into, in the order
 * given. `reports` and `expenses` are what was there before them.
 *
 * Filed one at a time, a week of receipts picked in no particular order came
 * apart: the first made a report, and one from five days later was too far
 * from it and made another. So they are placed together. A receipt goes to the
 * open report whose trip covers it, and a report with no dates of its own
 * grows as receipts join it, so a run of days stays whole. All the others
 * share one report, new unless an empty one is waiting. A receipt with no date
 * goes where most of the dated ones went.
 */
export function fileTogether(reports: Report[], expenses: Expense[], dates: string[]): string[] {
  const placed = new Map<number, string>()
  const known: { reportId: string; date: string }[] = expenses.map(({ reportId, date }) => ({ reportId, date }))
  for (let grew = true; grew; ) {
    grew = false
    dates.forEach((date, i) => {
      if (placed.has(i) || !isEntryDate(date)) return
      const id = tripCovering(reports, known, date)
      if (!id) return
      placed.set(i, id)
      known.push({ reportId: id, date })
      grew = true
    })
  }
  const rest = waitingReport(reports, expenses) ?? NEW_REPORT
  const counts = new Map<string, number>()
  dates.forEach((date, i) => {
    if (!isEntryDate(date)) return
    const id = placed.get(i) ?? rest
    placed.set(i, id)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  })
  let most = rest
  for (const [id, n] of counts) if (n > (counts.get(most) ?? 0)) most = id
  return dates.map((_, i) => placed.get(i) ?? most)
}

/**
 * A new report for a receipt with this date. Its trip dates are left blank, so
 * the card and the timeline go by the receipts' own dates until someone sets
 * them.
 */
export function makeReportFor(date: string): Report {
  const { projectNumber } = getProfile()
  return {
    id: newId(),
    name: newReportName(date),
    createdAt: Date.now(),
    startDate: '',
    endDate: '',
    ...(projectNumber ? { projectNumber } : {}),
  }
}

export const NEW_REPORT_PREFIX = 'Expenses, '

/** A name for a report made for a receipt: "Expenses, December 2026". Renamed with a tap. */
export function newReportName(date: string): string {
  const [y, m] = (isEntryDate(date) ? date : todayIso()).split('-').map(Number)
  const month = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  return `${NEW_REPORT_PREFIX}${month}`
}

/** A new report for expenses found without theirs: hidden ones, or ones from a damaged backup. */
export function makeRecoveredReport(): Report {
  return { id: newId(), name: 'Recovered expenses', createdAt: Date.now(), startDate: '', endDate: '' }
}
