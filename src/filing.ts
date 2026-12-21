import type { Expense, Report } from './types'
import { compareIsoDates, daysBetween, isEntryDate, todayIso, tripRange } from './types'

/** The report picker's value for "make a new report for this receipt". */
export const NEW_REPORT = '__new__'

/**
 * A receipt dated this many days either side of a trip still belongs to it:
 * the taxi to the airport the evening before, the parking paid the day after.
 */
const SLACK_DAYS = 2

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
  const open = reports.filter((r) => !r.filedAt)
  const byReport = new Map<string, Expense[]>()
  for (const e of expenses) byReport.set(e.reportId, [...(byReport.get(e.reportId) ?? []), e])

  let best: { id: string; start: string } | null = null
  for (const report of open) {
    const { start, end } = tripRange(report, byReport.get(report.id) ?? [])
    if (!start) continue
    const covers = daysBetween(start, day) >= -SLACK_DAYS && daysBetween(end || start, day) <= SLACK_DAYS
    if (covers && (!best || compareIsoDates(start, best.start) > 0)) best = { id: report.id, start }
  }
  if (best) return best.id

  const monthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000
  const fresh = open
    .filter((r) => !r.startDate && !r.endDate && !(byReport.get(r.id)?.length) && r.createdAt >= monthAgo)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
  return fresh?.id ?? NEW_REPORT
}

/** A name for a report made for a receipt: "Expenses, December 2026". Renamed with a tap. */
export function newReportName(date: string): string {
  const [y, m] = (isEntryDate(date) ? date : todayIso()).split('-').map(Number)
  const month = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  return `Expenses, ${month}`
}
