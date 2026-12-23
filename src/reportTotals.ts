import type { Expense, Report } from './types'
import { cardCharge, currencyOf, formatMoney, formatTotal, inUsd, roundMoney, usdTotal } from './types'
import { businessAmount, formatPersonalTotal, personalPortion } from './mealAllowance'

export interface ReportTotals {
  /** Everything spent, per currency: "$484.96 + €211.00". */
  spent: string
  /** Everything spent in US dollars, or null when all of it was already in USD or a rate is missing. */
  spentUsd: string | null
  /** The employee's own charges, or null when there are none. In USD when the business total is. */
  personal: string | null
  /** What is left for the company: spending minus personal charges. In USD when every currency has a rate. */
  business: string
  /**
   * With a rate missing, the business total stays per currency, and this is
   * the part of it that can be converted. Null otherwise.
   */
  partialUsd: string | null
  /** Currencies with no exchange rate. */
  missingRates: string[]
  /** What `partialUsd` leaves out: "EUR", or "2 EUR expenses" when the rest have a card charge. */
  leftOut: string[]
  /** The rates used, as "1 EUR = 1.1 USD". */
  rates: string[]
  /** Any expense is in a currency other than US dollars. */
  hasForeign: boolean
}

/** The totals an exported report ends with. */
export function reportTotals(report: Pick<Report, 'exchangeRates'>, expenses: Expense[]): ReportTotals {
  const currencies = [...new Set(expenses.map((e) => currencyOf(e.currency)))].sort()
  const foreign = currencies.filter((c) => c !== 'USD')
  const usd = usdTotal(expenses, report.exchangeRates)
  const personalUsd = expenses.reduce((sum, e) => sum + (inUsd(e, personalPortion(e), report.exchangeRates) ?? 0), 0)
  // A currency whose every expense has its own card charge uses no rate.
  const rated = new Set(expenses.filter((e) => cardCharge(e) === null).map((e) => currencyOf(e.currency)))
  // Taken from the two rounded figures, so that the lines on the page add up.
  const businessUsd = formatMoney(roundMoney(usd.total, 2) - roundMoney(personalUsd, 2), 'USD')
  const personal = formatPersonalTotal(expenses)
  const complete = usd.missingRates.length === 0
  const converted = foreign.length > 0 && complete
  return {
    spent: formatTotal(expenses),
    spentUsd: converted ? formatMoney(usd.total, 'USD') : null,
    personal: personal && converted ? formatMoney(personalUsd, 'USD') : personal,
    business: complete ? businessUsd : formatTotal(expenses.map((e) => ({ amount: businessAmount(e), currency: e.currency }))),
    partialUsd: !complete && expenses.some((e) => inUsd(e, e.amount, report.exchangeRates) !== null) ? businessUsd : null,
    missingRates: usd.missingRates,
    leftOut: usd.leftOut,
    hasForeign: foreign.length > 0,
    rates: foreign.filter((c) => rated.has(c) && !usd.missingRates.includes(c)).map((c) => `1 ${c} = ${report.exchangeRates![c]} USD`),
  }
}

/** One expense in US dollars, or null when it has no card charge and its currency no rate. */
export function expenseUsd(expense: Expense, report: Pick<Report, 'exchangeRates'>): string | null {
  const usd = inUsd(expense, expense.amount, report.exchangeRates)
  return usd === null ? null : formatMoney(usd, 'USD')
}
