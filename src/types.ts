export interface Report {
  id: string
  name: string
  createdAt: number
  /** ISO date string yyyy-mm-dd — the trip's Day 1, used for PDF/timeline headers. */
  startDate?: string
  /** ISO date string yyyy-mm-dd — the trip's last day. */
  endDate?: string
  /** Per-day cap on reimbursable Meals spending; unset/0 disables the food-balance feature. */
  dailyMealAllowance?: number
  /**
   * Currency the allowance is in, as a three-letter code. Meals in another
   * currency are converted with `exchangeRates` before they are counted.
   * Added in 1.31.0. Unset, as in every earlier report, the allowance is read
   * as being in whatever currency a day's meals are in.
   */
  mealAllowanceCurrency?: string
  /**
   * Project number this report is charged to, picked from the saved list in
   * the profile. Unset falls back to the profile's default project number.
   */
  projectNumber?: string
  /**
   * Manually-entered FOREIGN→USD rate per non-USD currency used in this
   * report — 1 unit of that currency in US dollars (e.g. `{ EUR: 1.08 }`).
   * Entered by the user, never fetched: this app makes no network calls
   * beyond loading itself, so there is no live-rate source to call.
   */
  exchangeRates?: Record<string, number>
  /**
   * When a PDF or CSV of this report was last handed over (ms since the
   * epoch). Set by the app after an export the browser accepted; added in
   * 1.25.0, so a report saved earlier has none.
   */
  exportedAt?: number
  /**
   * When the person marked this report as filed with their expense system
   * (ms since the epoch). Unset while the report is still open. Added in 1.25.0.
   */
  filedAt?: number
}

export interface Expense {
  id: string
  reportId: string
  /**
   * Order of creation within the report. The timeline is sorted by date and
   * time; this only breaks ties between expenses with neither apart. Before
   * 1.25.0 it could be set by hand with the move arrows.
   */
  position: number
  title: string
  merchant: string
  amount: number
  currency: string
  /** ISO date string yyyy-mm-dd */
  date: string
  /**
   * Local time of day on the receipt, 24-hour "HH:MM", or blank/unset when
   * not known. Optional; added in 1.25.0. Orders expenses within a day.
   */
  time?: string
  category: string
  notes: string
  imageId?: string
  /** Pages 2+ of a multi-page receipt (e.g. an uploaded PDF); page 1 is `imageId`. */
  extraImageIds?: string[]
  createdAt: number
  /** Portion of `amount` the employee is personally covering (not reimbursable). */
  personalAmount?: number
  /**
   * What the card was charged for the whole of `amount`, in US dollars, as
   * typed from the card statement. Only for an expense in another currency,
   * where it is used instead of the report's exchange rate. Unset, as in every
   * expense from before 1.35.0, the rate applies.
   */
  chargedUsd?: number
}

export interface ReceiptImage {
  id: string
  blob: Blob
}

export const CATEGORIES = [
  'Meals',
  'Travel',
  'Lodging',
  'Transport',
  'Supplies',
  'Entertainment',
  'Other',
] as const

/** A currency as every total compares it: trimmed capitals, and US dollars when blank. */
export function currencyOf(currency: string): string {
  return currency.trim().toUpperCase() || 'USD'
}

const currencyDigits = new Map<string, number>()

/** How many decimals a currency is shown with: 2 for USD, 0 for JPY, 3 for KWD. */
function displayDecimals(currency: string): number {
  let digits = currencyDigits.get(currency)
  if (digits === undefined) {
    try {
      digits = new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
    } catch {
      digits = 2 // Not a code: "€", saved by a version that took anything.
    }
    currencyDigits.set(currency, digits)
  }
  return digits
}

/** How many decimals an amount is kept to: two, or three where the currency has them (KWD, BHD). */
export function moneyDecimals(currency: string): number {
  return Math.max(2, displayDecimals(currencyOf(currency)))
}

/**
 * Drop what floating point adds to a sum or a product. 64.05 at a rate of 0.9
 * is exactly 57.645, but comes out as 57.644999999999996 and was rounded down.
 */
function withoutNoise(n: number): number {
  return Number(n.toPrecision(14))
}

/** Round to a number of decimals, halves away from zero, and never to -0. */
export function roundMoney(amount: number, decimals: number): number {
  const scale = 10 ** decimals
  return (Math.sign(amount) * Math.round(withoutNoise(Math.abs(amount) * scale))) / scale || 0
}

export function formatMoney(amount: number, currency: string): string {
  const code = currencyOf(currency)
  const rounded = roundMoney(amount, displayDecimals(code))
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).format(rounded)
  } catch {
    return `${code} ${rounded.toFixed(2)}`
  }
}

/**
 * Sum amounts per currency and format each separately, since expenses in a
 * report aren't necessarily all in the same currency and naively adding
 * raw numbers across currencies would produce a meaningless total.
 */
export function formatTotal(expenses: { amount: number; currency: string }[]): string {
  if (expenses.length === 0) return formatMoney(0, 'USD')
  const totals = new Map<string, number>()
  for (const e of expenses) {
    // Normalize case so "USD" and "usd" (e.g. from an older backup) merge
    // into one bucket instead of showing as two separate totals.
    const currency = currencyOf(e.currency)
    totals.set(currency, (totals.get(currency) ?? 0) + e.amount)
  }
  return [...totals].map(([currency, amount]) => formatMoney(amount, currency)).join(' + ')
}

const CURRENCY_CODE_RE = /^[A-Z]{3}$/

/** True for a currency code as it is stored: three capital letters, as in USD, EUR or GBP. */
export function isCurrencyCode(v: string): boolean {
  return CURRENCY_CODE_RE.test(v)
}

export const CURRENCY_CODE_MESSAGE = 'Enter the three-letter currency code, such as USD, EUR or GBP.'

/** The parts of an expense that decide what it is in US dollars. */
export type Convertible = Pick<Expense, 'amount' | 'currency' | 'chargedUsd'>

/**
 * What the card was charged for an expense in another currency, or null when
 * that was not entered. A value that cannot be a charge for it (it has no
 * amount, or only one of the two is a refund) is passed over.
 */
export function cardCharge(e: Convertible): number | null {
  const charged = e.chargedUsd
  if (charged === undefined || !Number.isFinite(charged) || currencyOf(e.currency) === 'USD') return null
  return charged * e.amount > 0 ? charged : null
}

/**
 * `part` of an expense (all of it, or its personal portion) in US dollars:
 * that share of the card charge where one was entered, otherwise converted
 * with the report's rate. Null when there is neither.
 */
export function inUsd(e: Convertible, part: number, exchangeRates: Record<string, number> | undefined): number | null {
  const currency = currencyOf(e.currency)
  if (currency === 'USD') return part
  const charged = cardCharge(e)
  if (charged !== null) return part === e.amount ? charged : roundMoney(withoutNoise((charged * part) / e.amount), 2)
  const rate = exchangeRates?.[currency]
  if (rate === undefined || !Number.isFinite(rate) || rate <= 0) return null
  return roundMoney(withoutNoise(part * rate), 2)
}

export interface UsdTotal {
  /** Sum of every expense that can be given in US dollars. */
  total: number
  /** Non-USD currencies with an expense that has neither a card charge nor a usable rate, which `total` leaves out. */
  missingRates: string[]
  /**
   * What `total` leaves out, in words: "EUR", or "2 EUR expenses" when other
   * expenses in that currency have a card charge and so are in it.
   */
  leftOut: string[]
}

/**
 * Convert a mixed-currency report total to USD using manually-entered rates
 * (1 unit of foreign currency = N USD) — there is no live-rate source since
 * this app makes no network calls beyond loading itself. A currency with no
 * rate set is excluded from the total and reported in `missingRates` rather
 * than silently treated as 1:1 with USD. An expense with its own card charge
 * needs no rate.
 *
 * Each expense is rounded to the cent before it is added, because the PDF
 * prints each one: someone adding up its "In USD" column gets this total.
 */
export function usdTotal(expenses: Convertible[], exchangeRates: Record<string, number> | undefined): UsdTotal {
  let total = 0
  const missing = new Map<string, number>()
  for (const e of expenses) {
    const usd = inUsd(e, e.amount, exchangeRates)
    if (usd === null) missing.set(currencyOf(e.currency), (missing.get(currencyOf(e.currency)) ?? 0) + 1)
    else total += usd
  }
  const missingRates = [...missing.keys()].sort()
  const charged = new Set(expenses.filter((e) => cardCharge(e) !== null).map((e) => currencyOf(e.currency)))
  const leftOut = missingRates.map((c) =>
    charged.has(c) ? `${missing.get(c)} ${c} expense${missing.get(c) === 1 ? '' : 's'}` : c,
  )
  return { total, missingRates, leftOut }
}

export function newId(): string {
  return crypto.randomUUID()
}

/** Today's date in the user's local timezone — not UTC, which would read as
 * tomorrow or yesterday for anyone west/east of UTC once local time crosses
 * a UTC day boundary while it's still the same calendar day locally. */
export function todayIso(): string {
  return isoDateOf(Date.now())
}

/** The local yyyy-mm-dd a moment (ms since the epoch) fell on. */
export function isoDateOf(ms: number): string {
  const d = new Date(ms)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

/**
 * Sort expenses by date (undated expenses last), then by time of day where
 * both have one, then by `position`, which is the order they were added in.
 * Within a day an expense with a time comes before one without: a receipt
 * with no time (a hotel folio, a parking ticket) is usually settled at the
 * end of the day.
 */
export function sortExpensesByDate(expenses: Expense[]): Expense[] {
  return [...expenses].sort((a, b) => {
    if (!a.date || !b.date) return Number(!a.date) - Number(!b.date) || a.position - b.position
    return compareIsoDates(a.date, b.date) || compareTimes(a.time, b.time) || a.position - b.position
  })
}

/** Order of two times of day: "HH:MM" earlier first, a missing time last. */
function compareTimes(a: string | undefined, b: string | undefined): number {
  const ta = timeMinutes(a)
  const tb = timeMinutes(b)
  if (ta === null || tb === null) return Number(ta === null) - Number(tb === null)
  return ta - tb
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/

/** True for a time of day as a time field writes it: "HH:MM" or "HH:MM:SS", 24-hour. */
export function isTimeOfDay(v: string): boolean {
  return TIME_RE.test(v)
}

/** Minutes after midnight for a stored time, or null when there is none. */
function timeMinutes(v: string | undefined): number | null {
  const m = v ? TIME_RE.exec(v) : null
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** A stored time shown in the person's own clock style ("7:05 PM" or "19:05"); blank when none. */
export function formatTime(v: string | undefined): string {
  const minutes = timeMinutes(v)
  if (minutes === null) return ''
  const d = new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60)
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/**
 * Calendar order of two yyyy-mm-dd dates, compared as numbers. Compared as
 * text, which is the same for four-digit years, a five-digit year saved by an
 * earlier version (20266) came before 9999.
 */
export function compareIsoDates(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return ay - by || am - bm || ad - bd
}

/**
 * The years a date typed into the app may have. A date field is easy to
 * mistype: Chrome stores a year typed as two digits as 0026, takes years of up
 * to six digits, and keeps whatever was typed. Earlier versions saved such
 * dates, and a restore still takes them (see backup.ts); this is the check on
 * a date typed now. An expense report's receipts fall well inside it, and the
 * receipt scanner already keeps to 2000 to 2100.
 */
export const FIRST_ENTRY_YEAR = 1900
export const LAST_ENTRY_YEAR = 2099
export const ENTRY_YEAR_MESSAGE = `Check the year in the date: it has to be between ${FIRST_ENTRY_YEAR} and ${LAST_ENTRY_YEAR}.`

/** True for a yyyy-mm-dd date with a year the app takes when one is typed. */
export function isEntryDate(iso: string): boolean {
  const match = /^(\d{4})-\d{2}-\d{2}$/.exec(iso)
  if (!match) return false
  const year = Number(match[1])
  return year >= FIRST_ENTRY_YEAR && year <= LAST_ENTRY_YEAR
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  // Set rather than passed to the constructor, which reads years 0 to 99 as
  // 1900 to 1999: a year saved as 0026 was shown, and counted, as 1926.
  const date = new Date(2000, m - 1, d)
  date.setFullYear(y, m - 1, d)
  return date
}

export function formatDate(iso: string): string {
  if (!iso) return '—'
  // A mistyped year from an earlier version (0026, 20266) is shown as it is
  // stored. Formatted, 0026 reads "Jul 22, 26", which passes for this year and
  // hides the mistake from the one person who can correct it.
  if (!isEntryDate(iso)) return iso
  return parseIsoDate(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

/** A date without its year when it is in the current year ("Dec 14"); with it otherwise. */
export function formatShortDate(iso: string, now: Date = new Date()): string {
  if (!iso) return ''
  if (!isEntryDate(iso)) return iso
  const d = parseIsoDate(iso)
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
}

/**
 * The days a report covers: its trip dates where set, otherwise the first and
 * last dates among its expenses. Either end may be blank.
 */
export function tripRange(report: Pick<Report, 'startDate' | 'endDate'>, expenses: { date: string }[]): {
  start: string
  end: string
} {
  const dated = expenses
    .map((e) => e.date)
    .filter(isEntryDate)
    .sort(compareIsoDates)
  const start = report.startDate && isEntryDate(report.startDate) ? report.startDate : (dated[0] ?? '')
  const end = report.endDate && isEntryDate(report.endDate) ? report.endDate : (dated[dated.length - 1] ?? start)
  return { start, end: end && start && compareIsoDates(end, start) < 0 ? start : end }
}

/** A trip's dates for a card: "Dec 14 – 17", "Nov 30 – Dec 3, 2025", or one day. Blank with no dates. */
export function formatTripRange(start: string, end: string, now: Date = new Date()): string {
  if (!start) return ''
  if (!end || end === start) return formatShortDate(start, now)
  const a = parseIsoDate(start)
  const b = parseIsoDate(end)
  const sameYear = a.getFullYear() === b.getFullYear()
  const thisYear = sameYear && a.getFullYear() === now.getFullYear()
  const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) => d.toLocaleDateString(undefined, opts)
  const first = fmt(a, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
  const second =
    sameYear && a.getMonth() === b.getMonth()
      ? fmt(b, { day: 'numeric' })
      : fmt(b, { month: 'short', day: 'numeric' })
  return `${first} – ${second}${thisYear ? '' : `, ${b.getFullYear()}`}`
}

/** Whole days from one yyyy-mm-dd date to another (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseIsoDate(to).getTime() - parseIsoDate(from).getTime()) / MS_PER_DAY)
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Map each distinct expense date to its "Day N" label. When the report has
 * a trip start date, Day N is the calendar offset from that date (Day 1 =
 * start date) — stable no matter which days actually have expenses. Falls
 * back to ranking by the expenses' own distinct dates (oldest = Day 1) for
 * reports created before trip dates existed. Expenses with no date aren't
 * given a day number.
 */
/**
 * How a day banner names its day. With a trip start date, an expense dated
 * before it gets a day number below 1, and the banner used to read "Day -254".
 * Those are labelled as before the trip instead; the number is kept for
 * ordering and colour.
 */
export function dayLabel(dayNumber: number): string {
  return dayNumber >= 1 ? `Day ${dayNumber}` : 'Pre-trip'
}

export function dayNumbersByDate(expenses: { date: string }[], tripStartDate?: string): Map<string, number> {
  const uniqueDates = [...new Set(expenses.map((e) => e.date).filter(Boolean))]
  const map = new Map<string, number>()
  // A trip start with a mistyped year, saved by an earlier version, numbered
  // the trip's days from that year: "Day 36526" with 0026 read as 1926. The
  // days are ranked instead, as for a report with no trip dates, until the
  // start is corrected.
  if (tripStartDate && isEntryDate(tripStartDate)) {
    const start = parseIsoDate(tripStartDate)
    for (const date of uniqueDates) {
      const offsetDays = Math.round((parseIsoDate(date).getTime() - start.getTime()) / MS_PER_DAY)
      map.set(date, offsetDays + 1)
    }
  } else {
    uniqueDates.sort(compareIsoDates)
    uniqueDates.forEach((date, i) => map.set(date, i + 1))
  }
  return map
}
