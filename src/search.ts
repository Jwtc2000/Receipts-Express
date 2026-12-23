import type { Expense } from './types'
import { cardCharge, formatMoney } from './types'

/**
 * Does this expense match a free-text search query on title, merchant, or
 * amount? Amount matches both the raw number ("12.34") and the formatted,
 * currency-symbol form ("$12.34"), so either is searchable. So does the amount
 * the card was charged, which is the one on the statement.
 */
export function expenseMatches(expense: Expense, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const charged = cardCharge(expense)
  return (
    expense.title.toLowerCase().includes(q) ||
    expense.merchant.toLowerCase().includes(q) ||
    expense.amount.toFixed(2).includes(q) ||
    formatMoney(expense.amount, expense.currency).toLowerCase().includes(q) ||
    (charged !== null && (charged.toFixed(2).includes(q) || formatMoney(charged, 'USD').toLowerCase().includes(q)))
  )
}
