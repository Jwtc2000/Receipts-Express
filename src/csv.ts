import type { Report, Expense } from './types'
import { currencyOf, inUsd, moneyDecimals, roundMoney } from './types'
import { personalPortion } from './mealAllowance'
import { safeFileName, shareOrDownloadFile } from './share'

// The US dollar columns, added in 1.35.0, come last: a spreadsheet or an import
// that goes by position still finds the others where they were.
const HEADERS = [
  'Date',
  'Title',
  'Merchant',
  'Category',
  'Amount',
  'Personal Amount',
  'Currency',
  'Notes',
  'Amount in USD',
  'Personal Amount in USD',
]

// Prepended to the CSV text so Excel on Windows reads non-ASCII
// merchant/title text as UTF-8 instead of guessing the wrong encoding.
const UTF8_BOM = '﻿'

// A cell whose first character is one of these is read as a formula by
// Excel/Sheets rather than literal text (CWE-1236 / CSV injection) — applied
// to every field this app doesn't generate itself. Date and Category look
// like fixed vocabularies but aren't: both are plain strings on Expense, and
// a restored backup can carry anything in them, so they get the same guard.
// A real ISO date or category name never starts with one of these characters,
// so nothing legitimate is altered. The amounts are the exception:
// they are numbers this file formats, where a leading "-" must stay a literal
// minus sign.
function neutralizeFormula(value: string): string {
  // Tab and carriage return too: some spreadsheet imports trim leading
  // whitespace and then evaluate what is left.
  const start = /^\s*[=+\-@＝＋－＠]|^[\t\r]/.test(value) ? `'${value}` : value
  // Where the decimal mark is a comma, a spreadsheet splits this file at
  // semicolons instead, so a formula after one (or after a tab or a line break)
  // opened in a cell of its own. A list in a note ("- taxi") is left alone,
  // unless what follows calls a function or another program ("- F(1)", "- a|b").
  return start.replace(/([;\t\r\n])(?=[\s"]*(?:[=@＝＠]|[+\-＋－](?:\S|[^;\t\r\n]*(?:[\w.]\(|\|))))/g, "$1'")
}

/** An amount as the screen and the PDF round it, with the decimals its currency has. */
function csvAmount(amount: number, currency: string): string {
  const decimals = moneyDecimals(currency)
  return roundMoney(amount, decimals).toFixed(decimals)
}

/** An amount in US dollars as the PDF gives it. Blank with no way to convert it. */
function csvUsd(usd: number | null): string {
  return usd === null ? '' : csvAmount(usd, 'USD')
}

function csvEscape(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** Plain, tabular CSV — no report name or grand-total row — so it opens
 * directly in Excel/Sheets/accounting tools without extra parsing. */
export function buildExpenseCsv(report: Pick<Report, 'exchangeRates'>, expenses: Expense[]): string {
  const rows = [
    HEADERS,
    ...expenses.map((e) => [
      neutralizeFormula(e.date),
      neutralizeFormula(e.title),
      neutralizeFormula(e.merchant),
      neutralizeFormula(e.category),
      csvAmount(e.amount, e.currency),
      csvAmount(personalPortion(e), e.currency),
      neutralizeFormula(currencyOf(e.currency)),
      neutralizeFormula(e.notes),
      csvUsd(inUsd(e, e.amount, report.exchangeRates)),
      csvUsd(inUsd(e, personalPortion(e), report.exchangeRates)),
    ]),
  ]
  return rows.map((row) => row.map(csvEscape).join(',')).join('\r\n')
}

/**
 * Export a report's expenses to CSV. On mobile this opens the share sheet;
 * elsewhere it downloads.
 */
export async function exportReportCsv(report: Report, expenses: Expense[]): Promise<boolean> {
  const csv = UTF8_BOM + buildExpenseCsv(report, expenses)
  const safeName = safeFileName(report.name, 'expense_report')
  const file = new File([csv], `${safeName}.csv`, { type: 'text/csv;charset=utf-8' })
  // True once the browser took the file; false when the share sheet was closed.
  return shareOrDownloadFile(file, `${report.name} — CSV export`)
}
