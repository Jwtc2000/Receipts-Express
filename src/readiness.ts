import type { Expense, Report } from './types'
import { cardCharge, currencyOf as code, usdTotal } from './types'

/** Something an expense is missing that an expense system will usually ask for. */
export type ExpenseIssue = 'no-receipt' | 'no-date' | 'no-amount' | 'no-rate'

export const ISSUE_LABEL: Record<ExpenseIssue, string> = {
  'no-receipt': 'No receipt',
  'no-date': 'No date',
  'no-amount': 'No amount',
  'no-rate': 'No exchange rate',
}

function hasRate(report: Pick<Report, 'exchangeRates'>, currency: string): boolean {
  const rate = report.exchangeRates?.[currency]
  return rate !== undefined && Number.isFinite(rate) && rate > 0
}

/** What this expense is missing, in the order a card shows it. */
export function expenseIssues(expense: Expense, report: Pick<Report, 'exchangeRates'>): ExpenseIssue[] {
  const issues: ExpenseIssue[] = []
  if (!expense.imageId) issues.push('no-receipt')
  if (!expense.date) issues.push('no-date')
  if (expense.amount === 0) issues.push('no-amount')
  const currency = code(expense.currency)
  if (currency !== 'USD' && !hasRate(report, currency) && cardCharge(expense) === null) issues.push('no-rate')
  return issues
}

/**
 * The report's issues as lines for the export menu: "2 expenses have no
 * receipt", "CAD has no exchange rate". Advice only; an export is never
 * refused for them, since some expenses (a parking meter, a toll) have no
 * receipt to give.
 */
export function reportIssueLines(
  report: Pick<Report, 'exchangeRates' | 'dailyMealAllowance' | 'mealAllowanceCurrency'>,
   expenses: Expense[],
): string[] {
  const counts = new Map<ExpenseIssue, number>()
  const unrated = new Set<string>()
  for (const e of expenses) {
    for (const issue of expenseIssues(e, report)) {
      counts.set(issue, (counts.get(issue) ?? 0) + 1)
      if (issue === 'no-rate') unrated.add(code(e.currency))
    }
  }
  const n = (issue: ExpenseIssue) => counts.get(issue) ?? 0
  const some = (count: number, what: string) =>
    `${count} expense${count === 1 ? ' has' : 's have'} ${what}`
  const lines: string[] = []
  if (n('no-date')) lines.push(some(n('no-date'), 'no date'))
  if (n('no-amount')) lines.push(some(n('no-amount'), 'an amount of 0'))
  if (n('no-receipt')) lines.push(some(n('no-receipt'), 'no receipt'))
  if (unrated.size) {
    const list = [...unrated].sort().join(', ')
    const leftOut = usdTotal(expenses, report.exchangeRates).leftOut.join(', ')
    // Named only when some of a currency's expenses have a card charge, and so are in the total.
    const what = leftOut !== list ? `out ${leftOut}` : `${unrated.size === 1 ? 'it' : 'them'} out`
    lines.push(`${list} ${unrated.size === 1 ? 'has' : 'have'} no exchange rate, so the USD total leaves ${what}`)
  }
  // A report from before 1.31.0: 60 is read as 60 of whatever a day's meals
  // are in, so a trip abroad may be measured against the wrong allowance.
  if (
    report.dailyMealAllowance &&
    !report.mealAllowanceCurrency &&
    expenses.some((e) => e.category === 'Meals' && code(e.currency) !== 'USD')
  ) {
    lines.push('The meal allowance has no currency set. Add one in the report menu')
  }
  return lines
}
