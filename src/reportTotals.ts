import type { Expense, Report } from './types'
import { formatMoney, formatTotal, usdTotal } from './types'
import { businessAmount, formatPersonalTotal } from './mealAllowance'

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
  /** The rates used, as "1 EUR = 1.1 USD". */
  rates: string[]
}

const cents = (n: number) => Math.round(n * 100)

/** The totals an exported report ends with. */
export function reportTotals(report: Pick<Report, 'exchangeRates'>, expenses: Expense[]): ReportTotals {
  const currencies = [...new Set(expenses.map((e) => e.currency.trim().toUpperCase()).filter(Boolean))].sort()
  const foreign = currencies.filter((c) => c !== 'USD')
  const usd = usdTotal(expenses, report.exchangeRates)
  const personalUsd = usdTotal(
    expenses.map((e) => ({ amount: e.personalAmount ?? 0, currency: e.currency })),
    report.exchangeRates,
  )
  // Taken from the two rounded figures, so that the lines on the page add up.
  const businessUsd = formatMoney((cents(usd.total) - cents(personalUsd.total)) / 100, 'USD')
  const personal = formatPersonalTotal(expenses)
  const complete = usd.missingRates.length === 0
  const converted = foreign.length > 0 && complete
  return {
    spent: formatTotal(expenses),
    spentUsd: converted ? formatMoney(usd.total, 'USD') : null,
    personal: personal && converted ? formatMoney(personalUsd.total, 'USD') : personal,
    business: complete ? businessUsd : formatTotal(expenses.map((e) => ({ amount: businessAmount(e), currency: e.currency }))),
    partialUsd: !complete && usd.missingRates.length < currencies.length ? businessUsd : null,
    missingRates: usd.missingRates,
    rates: foreign.filter((c) => !usd.missingRates.includes(c)).map((c) => `1 ${c} = ${report.exchangeRates![c]} USD`),
  }
}

/** One expense in US dollars, or null when its currency has no rate. */
export function expenseUsd(expense: Expense, report: Pick<Report, 'exchangeRates'>): string | null {
  const { total, missingRates } = usdTotal([expense], report.exchangeRates)
  return missingRates.length > 0 ? null : formatMoney(total, 'USD')
}
