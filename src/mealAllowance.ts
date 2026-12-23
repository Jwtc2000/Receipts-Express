import type { Expense, Report } from './types'
import { cardCharge, currencyOf, formatMoney, inUsd, moneyDecimals, roundMoney } from './types'

/**
 * The part of an expense the employee pays. Before 1.13.0 a refund, typed as a
 * negative amount, was always saved with a personal portion equal to it,
 * whatever was typed: the portion was cut down to the amount. Read as it is
 * stored, that makes the whole refund personal, and the business total left
 * the refund out. It is read as no personal portion, which is what was meant.
 */
export function personalPortion(expense: Pick<Expense, 'amount' | 'personalAmount'>): number {
  const personal = expense.personalAmount ?? 0
  return expense.amount < 0 && personal === expense.amount ? 0 : personal
}

/** The reimbursable portion of an expense — its amount minus whatever the
 * employee has designated as personal (not the company's to cover). */
export function businessAmount(expense: Expense): number {
  return expense.amount - personalPortion(expense)
}

export interface FoodBalance {
  used: number
  allowance: number
  remaining: number
  over: boolean
  currency: string
  /** No currency is set for the allowance and the day's meals are in more than one, so no figure is given. */
  mixed: boolean
  /** Currencies with no exchange rate to convert the day's meals with. No figure is given when there are any. */
  missingRates: string[]
}

/** US dollars for one unit of a currency, or null when the report has no usable rate for it. */
function usdRate(currency: string, rates: Report['exchangeRates']): number | null {
  if (currency === 'USD') return 1
  const rate = rates?.[currency]
  return rate !== undefined && Number.isFinite(rate) && rate > 0 ? rate : null
}

/**
 * How much of a day's Meals-category spending (after excluding personal
 * portions) counts against the daily allowance, and what's left.
 *
 * With `allowanceCurrency` set, meals in any other currency are converted to
 * it with the report's own rates. A day that needs a rate nobody has entered
 * gets no figure. A meal with its own card charge counts as that charge.
 *
 * Without it (every report from before 1.31.0) the allowance is read as being
 * in whatever currency that day's meals are in, as it always was, so that an
 * update does not move the figures on a report already in progress. That only
 * works when they are all in one: a USD 12 breakfast and a EUR 40 dinner used
 * to be added as 52 and printed as "$52.00 used". A day like that is marked
 * `mixed` and no figure is given, because any figure would be wrong.
 */
export function foodBalanceForDate(
  expenses: Expense[],
  date: string,
  allowance: number,
  allowanceCurrency?: string,
  rates?: Report['exchangeRates'],
): FoodBalance {
  const meals = expenses.filter((e) => e.date === date && e.category === 'Meals')
  const currencies = [...new Set(meals.map((e) => currencyOf(e.currency)))]
  const set = allowanceCurrency?.trim().toUpperCase()
  const currency = set || currencies[0] || 'USD'
  const none = { used: 0, allowance, remaining: allowance, over: false, currency, mixed: false, missingRates: [] }
  if (!set && currencies.length > 1) return { ...none, mixed: true }

  const foreign = currencies.filter((c) => c !== currency)
  if (foreign.length > 0) {
    const needed = foreign.filter((c) => meals.some((e) => currencyOf(e.currency) === c && cardCharge(e) === null))
    const missingRates = [...needed, currency].filter((c) => usdRate(c, rates) === null).sort()
    if (missingRates.length > 0) return { ...none, missingRates }
  }

  // Rounded to the cent at each step. As floating-point, three meals adding
  // up to exactly the allowance (5.02 + 29.60 + 15.38 against 50) came out a
  // hair over it, and the day was flagged "$0.00 over".
  // The same went wrong in thousandths for a currency that has them (KWD).
  const decimals = moneyDecimals(currency)
  let used = 0
  for (const c of currencies) {
    const own = moneyDecimals(c)
    const inCurrency = meals.filter((e) => currencyOf(e.currency) === c)
    // A meal already in the allowance's currency is not converted, so what the
    // card was charged for it does not come into it.
    const charged = c === currency ? [] : inCurrency.filter((e) => cardCharge(e) !== null)
    const spent = inCurrency
      .filter((e) => !charged.includes(e))
      .reduce((sum, e) => roundMoney(sum + roundMoney(businessAmount(e), own), own), 0)
    if (c === currency) used += spent
    else if (spent !== 0) used += roundMoney((spent * usdRate(c, rates)!) / usdRate(currency, rates)!, decimals)
    for (const e of charged) {
      // The charge less the personal part of it, as the report's totals have it.
      const usd = cardCharge(e)! - inUsd(e, personalPortion(e), rates)!
      used += roundMoney(usd / usdRate(currency, rates)!, decimals)
    }
    used = roundMoney(used, decimals)
  }
  const remaining = roundMoney(allowance - used, decimals)
  return { ...none, used, remaining, over: remaining < 0 }
}

/** A day's food balance on a report, or null when the report has no allowance. */
export function reportFoodBalance(
  report: Pick<Report, 'dailyMealAllowance' | 'mealAllowanceCurrency' | 'exchangeRates'>,
  expenses: Expense[],
  date: string,
): FoodBalance | null {
  if (!report.dailyMealAllowance) return null
  return foodBalanceForDate(expenses, date, report.dailyMealAllowance, report.mealAllowanceCurrency, report.exchangeRates)
}

/** "Food $45.00 used · $5.00 left" or, over budget, "Food $60.00 used · $10.00 over". */
export function formatFoodBalance(balance: FoodBalance): string {
  if (balance.mixed) return 'Food not totalled · meals in more than one currency'
  if (balance.missingRates.length > 0) return `Food not totalled · no exchange rate for ${balance.missingRates.join(', ')}`
  const used = formatMoney(balance.used, balance.currency)
  const rest = formatMoney(Math.abs(balance.remaining), balance.currency)
  return balance.over ? `Food ${used} used · ${rest} over` : `Food ${used} used · ${rest} left`
}

/** The same in as few words as say it, for a day's header in the app: "$5.00 left", "$10.00 over". */
export function formatFoodShort(balance: FoodBalance): string {
  if (balance.mixed) return 'Mixed currencies'
  if (balance.missingRates.length > 0) return `No ${balance.missingRates.join(', ')} rate`
  return `${formatMoney(Math.abs(balance.remaining), balance.currency)} ${balance.over ? 'over' : 'left'}`
}

/** How much of the day's allowance is used, from 0 to 1. 0 when there is no figure. */
export function foodUsedShare(balance: FoodBalance): number {
  return balance.allowance > 0 ? Math.min(1, Math.max(0, balance.used / balance.allowance)) : 0
}

/** Per-currency totals of the personal (non-reimbursable) portion the
 * employee owes back to the company, across every expense in a report. */
export function personalTotalsByCurrency(expenses: Expense[]): Map<string, number> {
  const totals = new Map<string, number>()
  for (const e of expenses) {
    // A refund's own personal portion is negative, and comes off what is owed.
    const personal = personalPortion(e)
    if (personal === 0) continue
    const currency = currencyOf(e.currency)
    totals.set(currency, (totals.get(currency) ?? 0) + personal)
  }
  return totals
}

/** Formatted "employee pays credit card company" total, or null if nothing is owed. */
export function formatPersonalTotal(expenses: Expense[]): string | null {
  const totals = personalTotalsByCurrency(expenses)
  if (totals.size === 0) return null
  return [...totals].map(([currency, amount]) => formatMoney(amount, currency)).join(' + ')
}
