import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  formatTotal,
  usdTotal,
  dayLabel,
  dayNumbersByDate,
  formatDate,
  isEntryDate,
  sortExpensesByDate,
  todayIso,
  isTimeOfDay,
  formatTripRange,
  formatShortDate,
  tripRange,
  daysBetween,
} from './types'
import type { Expense } from './types'

function makeExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 'e1',
    reportId: 'r1',
    position: 0,
    title: '',
    merchant: '',
    amount: 0,
    currency: 'USD',
    date: '',
    category: 'Other',
    notes: '',
    createdAt: 1,
    ...overrides,
  }
}

// The money formatting follows the machine's locale, as the app does. These
// tests are about the arithmetic, so the expected text is formatted the same
// way; written as '$35.00' they failed on any machine not set to US English.
const usd = (n: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(n)

describe('formatTotal', () => {
  it('sums same-currency expenses into a single total', () => {
    expect(
      formatTotal([
        { amount: 20, currency: 'USD' },
        { amount: 15, currency: 'USD' },
      ]),
    ).toBe(usd(35))
  })

  it('keeps different currencies separate instead of summing raw numbers', () => {
    const result = formatTotal([
      { amount: 20, currency: 'USD' },
      { amount: 15, currency: 'EUR' },
    ])
    expect(result).toContain('$20.00')
    expect(result).toContain('€15.00')
    expect(result).not.toContain('35')
  })

  it('returns a zero total for an empty report', () => {
    expect(formatTotal([])).toBe(usd(0))
  })

  it('merges currency codes that only differ by case (regression)', () => {
    expect(
      formatTotal([
        { amount: 20, currency: 'USD' },
        { amount: 15, currency: 'usd' },
      ]),
    ).toBe(usd(35))
  })
})

describe('usdTotal', () => {
  it('sums USD expenses with no rates needed', () => {
    const result = usdTotal([{ amount: 20, currency: 'USD' }, { amount: 15, currency: 'usd' }], undefined)
    expect(result).toEqual({ total: 35, missingRates: [], leftOut: [] })
  })

  it('converts a rated foreign currency and adds it to the USD total', () => {
    const result = usdTotal(
      [
        { amount: 20, currency: 'USD' },
        { amount: 100, currency: 'EUR' },
      ],
      { EUR: 1.08 },
    )
    expect(result.total).toBeCloseTo(20 + 100 * 1.08)
    expect(result.missingRates).toEqual([])
  })

  it('excludes an unrated currency from the total and reports it as missing', () => {
    const result = usdTotal(
      [
        { amount: 20, currency: 'USD' },
        { amount: 100, currency: 'EUR' },
      ],
      undefined,
    )
    expect(result.total).toBe(20)
    expect(result.missingRates).toEqual(['EUR'])
  })

  it('treats a zero or negative rate as missing rather than zeroing out the total', () => {
    const result = usdTotal([{ amount: 100, currency: 'EUR' }], { EUR: 0 })
    expect(result.total).toBe(0)
    expect(result.missingRates).toEqual(['EUR'])
  })

  it('handles multiple foreign currencies, some rated and some not', () => {
    const result = usdTotal(
      [
        { amount: 100, currency: 'EUR' },
        { amount: 50, currency: 'GBP' },
        { amount: 30, currency: 'CHF' },
      ],
      { EUR: 1.08, CHF: 1.12 },
    )
    expect(result.total).toBeCloseTo(100 * 1.08 + 30 * 1.12)
    expect(result.missingRates).toEqual(['GBP'])
  })
})

describe('dayNumbersByDate', () => {
  it('ranks distinct dates chronologically starting at 1', () => {
    const map = dayNumbersByDate([{ date: '2026-07-19' }, { date: '2026-07-18' }, { date: '2026-07-20' }])
    expect(map.get('2026-07-18')).toBe(1)
    expect(map.get('2026-07-19')).toBe(2)
    expect(map.get('2026-07-20')).toBe(3)
  })

  it('gives repeated dates the same day number', () => {
    const map = dayNumbersByDate([{ date: '2026-07-18' }, { date: '2026-07-19' }, { date: '2026-07-18' }])
    expect(map.get('2026-07-18')).toBe(1)
    expect(map.get('2026-07-19')).toBe(2)
    expect(map.size).toBe(2)
  })

  it('ranks by calendar date regardless of array order', () => {
    // Same set of dates, listed in a different order, should rank identically.
    const map = dayNumbersByDate([{ date: '2026-07-20' }, { date: '2026-07-18' }, { date: '2026-07-19' }])
    expect(map.get('2026-07-18')).toBe(1)
    expect(map.get('2026-07-19')).toBe(2)
    expect(map.get('2026-07-20')).toBe(3)
  })

  it('excludes expenses with no date', () => {
    const map = dayNumbersByDate([{ date: '2026-07-18' }, { date: '' }])
    expect(map.has('')).toBe(false)
    expect(map.size).toBe(1)
  })

  it('returns an empty map when no expenses have a date', () => {
    expect(dayNumbersByDate([{ date: '' }, { date: '' }]).size).toBe(0)
  })

  it('computes Day N as the offset from the trip start date when given one', () => {
    const map = dayNumbersByDate([{ date: '2026-07-20' }, { date: '2026-07-18' }], '2026-07-18')
    expect(map.get('2026-07-18')).toBe(1)
    expect(map.get('2026-07-20')).toBe(3)
  })

  it('keeps trip-start-based Day N stable even when a day has no expenses', () => {
    // Only day 1 and day 4 have expenses, but day 4 should still read "Day 4",
    // not "Day 2" (which a rank-based scheme would produce).
    const map = dayNumbersByDate([{ date: '2026-07-18' }, { date: '2026-07-21' }], '2026-07-18')
    expect(map.get('2026-07-18')).toBe(1)
    expect(map.get('2026-07-21')).toBe(4)
  })

  it('allows a date before the trip start to read as Day 0 or earlier', () => {
    const map = dayNumbersByDate([{ date: '2026-07-17' }], '2026-07-18')
    expect(map.get('2026-07-17')).toBe(0)
  })

  // Saved by an earlier version from a year typed as two digits. Counted from
  // it, the trip's days were labelled "Day 36526".
  it.each(['0026-07-18', '20266-07-18'])('ranks the days instead of counting from a trip start of %s', (start) => {
    const map = dayNumbersByDate([{ date: '2026-07-20' }, { date: '2026-07-18' }], start)
    expect(map.get('2026-07-18')).toBe(1)
    expect(map.get('2026-07-20')).toBe(2)
  })

  // As text, "10000-07-18" sorts before "9999-07-18".
  it('ranks a five-digit year after a four-digit one', () => {
    const map = dayNumbersByDate([{ date: '10000-07-18' }, { date: '9999-07-18' }], '10000-07-18')
    expect(map.get('9999-07-18')).toBe(1)
    expect(map.get('10000-07-18')).toBe(2)
  })
})

describe('isEntryDate', () => {
  it.each(['1900-01-01', '2026-07-18', '2099-12-31'])('takes %s', (date) => {
    expect(isEntryDate(date)).toBe(true)
  })

  // What Chrome's date field stores for a year typed as two or three digits,
  // or with one digit too many.
  it.each(['0026-07-18', '0202-07-18', '20266-07-18', '1899-12-31', '2100-01-01', '', 'yesterday'])(
    'refuses %s',
    (date) => {
      expect(isEntryDate(date)).toBe(false)
    },
  )
})

describe('formatDate', () => {
  it('formats a date', () => {
    expect(formatDate('2026-07-18')).toBe(new Date(2026, 6, 18).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }))
  })

  // Formatted, 0026 came out as 1926; correctly formatted, "Jul 18, 26" would
  // pass for this year. Shown as stored, the mistake is plain to see.
  it.each(['0026-07-18', '20266-07-18'])('shows %s as it is stored', (date) => {
    expect(formatDate(date)).toBe(date)
  })

  it('shows a dash for no date', () => {
    expect(formatDate('')).toBe('—')
  })
})

describe('sortExpensesByDate', () => {
  // As text, "20266-07-18" sorts before "2027-01-01". In calendar order, and
  // so in the same order as the day numbers, it comes after.
  it('puts a five-digit year after every four-digit one, and an undated expense last', () => {
    const sorted = sortExpensesByDate([
      makeExpense({ id: 'undated', date: '' }),
      makeExpense({ id: 'far', date: '20266-07-18' }),
      makeExpense({ id: 'near', date: '2027-01-01' }),
      makeExpense({ id: 'old', date: '0026-07-18' }),
    ])
    expect(sorted.map((e) => e.id)).toEqual(['old', 'near', 'far', 'undated'])
  })

  it('sorts by date ascending', () => {
    const sorted = sortExpensesByDate([
      makeExpense({ id: 'b', date: '2026-07-19' }),
      makeExpense({ id: 'a', date: '2026-07-18' }),
    ])
    expect(sorted.map((e) => e.id)).toEqual(['a', 'b'])
  })

  it('breaks ties within the same date by position', () => {
    const sorted = sortExpensesByDate([
      makeExpense({ id: 'b', date: '2026-07-18', position: 1 }),
      makeExpense({ id: 'a', date: '2026-07-18', position: 0 }),
    ])
    expect(sorted.map((e) => e.id)).toEqual(['a', 'b'])
  })

  // Times came in 1.25.0, when the move arrows went: the order within a day
  // is the order on the receipts, with the order they were added as the
  // tie-break.
  it('orders a day by time, ahead of the order the expenses were added', () => {
    const sorted = sortExpensesByDate([
      makeExpense({ id: 'dinner', date: '2026-07-18', time: '19:05', position: 0 }),
      makeExpense({ id: 'lunch', date: '2026-07-18', time: '12:30', position: 1 }),
      makeExpense({ id: 'breakfast', date: '2026-07-18', time: '07:45:10', position: 2 }),
    ])
    expect(sorted.map((e) => e.id)).toEqual(['breakfast', 'lunch', 'dinner'])
  })

  it('puts an expense with no time after the timed ones of its day, but before the next day', () => {
    const sorted = sortExpensesByDate([
      makeExpense({ id: 'next-day', date: '2026-07-19', time: '06:00', position: 0 }),
      makeExpense({ id: 'hotel', date: '2026-07-18', position: 1 }),
      makeExpense({ id: 'blank', date: '2026-07-18', time: '', position: 2 }),
      makeExpense({ id: 'taxi', date: '2026-07-18', time: '22:10', position: 3 }),
    ])
    expect(sorted.map((e) => e.id)).toEqual(['taxi', 'hotel', 'blank', 'next-day'])
  })

  it('sorts undated expenses after every dated one', () => {
    const sorted = sortExpensesByDate([
      makeExpense({ id: 'undated', date: '', position: 0 }),
      makeExpense({ id: 'dated', date: '2026-07-18', position: 1 }),
    ])
    expect(sorted.map((e) => e.id)).toEqual(['dated', 'undated'])
  })

  it('does not mutate the input array', () => {
    const input = [makeExpense({ id: 'a', date: '2026-07-19' }), makeExpense({ id: 'b', date: '2026-07-18' })]
    const original = [...input]
    sortExpensesByDate(input)
    expect(input).toEqual(original)
  })
})

describe('isTimeOfDay', () => {
  it('takes the times a time field writes', () => {
    for (const t of ['00:00', '07:45', '23:59', '18:30:15']) expect(isTimeOfDay(t)).toBe(true)
  })
  it('refuses anything else', () => {
    for (const t of ['', '24:00', '7:45', '12:60', '12:30 PM', '12.30']) expect(isTimeOfDay(t)).toBe(false)
  })
})

describe('trip dates on a card', () => {
  const now = new Date(2026, 11, 21)
  it('uses the report dates where set and the expense dates otherwise', () => {
    const expenses = [{ date: '2026-12-15' }, { date: '' }, { date: '2026-12-12' }]
    expect(tripRange({ startDate: '2026-12-10', endDate: '2026-12-16' }, expenses)).toEqual({ start: '2026-12-10', end: '2026-12-16' })
    expect(tripRange({ startDate: '', endDate: '' }, expenses)).toEqual({ start: '2026-12-12', end: '2026-12-15' })
    expect(tripRange({}, [])).toEqual({ start: '', end: '' })
  })
  it('ignores a mistyped year saved by an earlier version', () => {
    expect(tripRange({ startDate: '0026-12-10' }, [{ date: '2026-12-12' }])).toEqual({ start: '2026-12-12', end: '2026-12-12' })
  })
  it('shortens a range in one month, and leaves off the current year', () => {
    expect(formatTripRange('2026-12-14', '2026-12-17', now)).toMatch(/^Dec 14 – 17$/)
    expect(formatTripRange('2026-11-30', '2026-12-03', now)).toMatch(/^Nov 30 – Dec 3$/)
    expect(formatTripRange('2025-12-30', '2026-01-02', now)).toMatch(/^Dec 30, 2025 – Jan 2, 2026$/)
    expect(formatTripRange('2025-03-01', '2025-03-04', now)).toMatch(/^Mar 1 – 4, 2025$/)
    expect(formatTripRange('2026-12-14', '2026-12-14', now)).toBe(formatShortDate('2026-12-14', now))
    expect(formatTripRange('', '', now)).toBe('')
  })
  it('counts days between two dates', () => {
    expect(daysBetween('2026-12-17', '2026-12-21')).toBe(4)
    expect(daysBetween('2026-12-21', '2026-12-17')).toBe(-4)
  })
})

describe('todayIso', () => {
  const originalTz = process.env.TZ

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    // An unset TZ restored as the string "undefined" would be read as a
    // time-zone name by whatever ran next.
    if (originalTz === undefined) delete process.env.TZ
    else process.env.TZ = originalTz
  })

  it('returns the local calendar date, not the UTC date (regression)', () => {
    // 11pm on the 27th in Los Angeles is already 6am on the 28th in UTC —
    // a UTC-based implementation would wrongly report "tomorrow".
    process.env.TZ = 'America/Los_Angeles'
    vi.setSystemTime(new Date('2026-07-27T23:00:00-07:00'))
    expect(todayIso()).toBe('2026-07-27')
  })

  it('also holds true east of UTC, where local time is already the next UTC day (regression)', () => {
    // 1am on the 28th in Tokyo is still the 27th in UTC — a UTC-based
    // implementation would wrongly report "yesterday".
    process.env.TZ = 'Asia/Tokyo'
    vi.setSystemTime(new Date('2026-07-28T01:00:00+09:00'))
    expect(todayIso()).toBe('2026-07-28')
  })
})

describe('dayLabel', () => {
  it('numbers days from the trip start', () => {
    expect(dayLabel(1)).toBe('Day 1')
    expect(dayLabel(12)).toBe('Day 12')
  })

  it('labels a receipt dated before the trip instead of numbering it below 1', () => {
    expect(dayLabel(0)).toBe('Pre-trip')
    expect(dayLabel(-254)).toBe('Pre-trip')
  })
})
