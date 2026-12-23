import { describe, expect, it } from 'vitest'
import { buildExpenseCsv as buildCsv } from './csv'
import type { Expense } from './types'

function makeExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 'e1',
    reportId: 'r1',
    position: 0,
    title: 'Team lunch',
    merchant: "Joe's Diner",
    amount: 42.5,
    currency: 'USD',
    date: '2026-07-18',
    category: 'Meals',
    notes: '',
    createdAt: 1,
    ...overrides,
  }
}

/** The CSV of a report with no exchange rates. */
const buildExpenseCsv = (expenses: Expense[]) => buildCsv({}, expenses)

describe('buildExpenseCsv', () => {
  it('writes the header row even with no expenses', () => {
    expect(buildExpenseCsv([])).toBe('Date,Title,Merchant,Category,Amount,Personal Amount,Currency,Notes,Amount in USD,Personal Amount in USD')
  })

  it('writes one row per expense, in order, with amount formatted to two decimals', () => {
    const csv = buildExpenseCsv([
      makeExpense({ title: 'Lunch', amount: 12 }),
      makeExpense({ title: 'Dinner', amount: 30.5 }),
    ])
    const lines = csv.split('\r\n')
    expect(lines[0]).toBe('Date,Title,Merchant,Category,Amount,Personal Amount,Currency,Notes,Amount in USD,Personal Amount in USD')
    expect(lines[1]).toContain('Lunch')
    expect(lines[1]).toContain('12.00')
    expect(lines[2]).toContain('Dinner')
    expect(lines[2]).toContain('30.50')
  })

  it('includes the personal (non-reimbursable) portion of an expense (regression)', () => {
    const csv = buildExpenseCsv([makeExpense({ amount: 150, personalAmount: 20 })])
    const cols = csv.split('\r\n')[1].split(',')
    expect(cols[4]).toBe('150.00')
    expect(cols[5]).toBe('20.00')
  })

  it('writes 0.00 for the personal amount column when there is no personal portion', () => {
    const csv = buildExpenseCsv([makeExpense({ personalAmount: undefined })])
    const cols = csv.split('\r\n')[1].split(',')
    expect(cols[5]).toBe('0.00')
  })

  it('neutralizes a leading formula character in free-text fields (CSV injection regression)', () => {
    const csv = buildExpenseCsv([
      makeExpense({ title: '-15% discount', merchant: '=cmd', notes: '+1 212 555 0199' }),
    ])
    const cols = csv.split('\r\n')[1].split(',')
    expect(cols[1]).toBe("'-15% discount")
    expect(cols[2]).toBe("'=cmd")
    expect(cols[7]).toBe("'+1 212 555 0199")
  })

  // Date and Category look like fixed vocabularies picked from a date input
  // and a <select>, which is why they went unguarded at first. They are plain
  // strings on Expense, and a restored backup can carry anything in them, so
  // they are as reachable by an attacker-supplied value as Title or Notes.
  it('neutralizes a leading formula character in the date and category columns (CSV injection regression)', () => {
    const csv = buildExpenseCsv([makeExpense({ date: '=1+1', category: '-Meals' })])
    const cols = csv.split('\r\n')[1].split(',')
    expect(cols[0]).toBe("'=1+1")
    expect(cols[3]).toBe("'-Meals")
  })

  it('leaves an ordinary date and category untouched', () => {
    // No real ISO date or category name starts with = + - or @, so the guard
    // above changes nothing a user will ever actually see.
    const csv = buildExpenseCsv([makeExpense({ date: '2026-07-18', category: 'Meals' })])
    const cols = csv.split('\r\n')[1].split(',')
    expect(cols[0]).toBe('2026-07-18')
    expect(cols[3]).toBe('Meals')
  })

  it('guards every column the app does not generate itself', () => {
    // Currency too — it is free text with a 3-character cap in the editor, not
    // a closed list. Amount and Personal Amount are deliberately excluded; the
    // next case pins why.
    const csv = buildExpenseCsv([
      makeExpense({
        date: '@now',
        title: '=1',
        merchant: '+1',
        category: '-x',
        currency: '=US',
        notes: '@cmd',
      }),
    ])
    const cols = csv.split('\r\n')[1].split(',')
    expect([cols[0], cols[1], cols[2], cols[3], cols[6], cols[7]]).toEqual([
      "'@now",
      "'=1",
      "'+1",
      "'-x",
      "'=US",
      "'@cmd",
    ])
  })

  it('does not mangle a genuinely negative amount with the formula guard', () => {
    const csv = buildExpenseCsv([makeExpense({ amount: -5, personalAmount: -2 })])
    const cols = csv.split('\r\n')[1].split(',')
    expect(cols[4]).toBe('-5.00')
    expect(cols[5]).toBe('-2.00')
  })

  it('quotes fields containing commas', () => {
    const csv = buildExpenseCsv([makeExpense({ merchant: 'Smith, Jones & Co' })])
    expect(csv).toContain('"Smith, Jones & Co"')
  })

  it('quotes and escapes fields containing double quotes', () => {
    const csv = buildExpenseCsv([makeExpense({ notes: 'Said "great service"' })])
    expect(csv).toContain('"Said ""great service"""')
  })

  it('quotes fields containing newlines', () => {
    const csv = buildExpenseCsv([makeExpense({ notes: 'Line one\nLine two' })])
    expect(csv).toContain('"Line one\nLine two"')
  })

  it('leaves plain fields unquoted', () => {
    const csv = buildExpenseCsv([makeExpense({ title: 'Plain Title' })])
    expect(csv).toContain('Plain Title')
    expect(csv).not.toContain('"Plain Title"')
  })
  it('neutralises a cell that starts with a tab or carriage return', () => {
    const csv = buildExpenseCsv([makeExpense({ title: '\t=1+1', notes: '\r=2+2' })])
    // Guarded on both sides of the tab, which some imports split at.
    expect(csv).toContain("'\t'=1+1")
    expect(csv).toContain("'\r'=2+2")
  })

  it('neutralises a formula after a semicolon or a line break, where a comma-decimal spreadsheet starts a cell', () => {
    const csv = buildExpenseCsv([
      makeExpense({ title: 'Taxi;=HYPERLINK("x")', merchant: 'Cab;+SUM(1)', notes: 'one\n@SUM(1)\n- tip; 5-6 pm' }),
    ])
    expect(csv).toContain("Taxi;'=HYPERLINK")
    expect(csv).toContain("Cab;'+SUM(1)")
    // A list in a note, and an ordinary semicolon, are left as they were typed.
    expect(csv).toContain("one\n'@SUM(1)\n- tip; 5-6 pm")
    // A sign, then a space, still starts a formula; a list item does not.
    const spaced = buildExpenseCsv([makeExpense({ title: 'Taxi;- WEBSERVICE("x")', merchant: "Cab;+ cmd|'/C x'!A0", notes: '\n- taxi (airport)' })])
    expect(spaced).toContain("Taxi;'- WEBSERVICE")
    expect(spaced).toContain("Cab;'+ cmd|")
    expect(spaced).toContain('\n- taxi (airport)')
  })

  it('neutralises full-width formula characters, and ones behind a space', () => {
    const csv = buildExpenseCsv([makeExpense({ title: '＝1+1', merchant: ' =1+1' })])
    expect(csv).toContain("'＝1+1,' =1+1")
  })

  it('keeps the third decimal of a currency that has one, and rounds as the screen does', () => {
    const cols = (e: Partial<Expense>) => buildExpenseCsv([makeExpense(e)]).split('\r\n')[1].split(',')
    // 12.345 dinars was written as 12.35 beside "KWD 12.345" on the PDF.
    expect(cols({ amount: 12.345, personalAmount: 0.005, currency: 'KWD' }).slice(4, 7)).toEqual(['12.345', '0.005', 'KWD'])
    expect(cols({ amount: 1.005 })[4]).toBe('1.01')
    expect(cols({ amount: 1980, currency: 'JPY' })[4]).toBe('1980.00')
  })

  it('writes no personal amount for a refund saved with the whole of it as personal', () => {
    const cols = buildExpenseCsv([makeExpense({ amount: -40, personalAmount: -40 })]).split('\r\n')[1].split(',')
    expect(cols.slice(4, 6)).toEqual(['-40.00', '0.00'])
  })
})

describe('the US dollar columns', () => {
  const usd = (e: Partial<Expense>, exchangeRates?: Record<string, number>) =>
    buildCsv({ exchangeRates }, [makeExpense(e)]).split('\r\n')[1].split(',').slice(8)

  it('converts with the rate, and repeats an amount already in dollars', () => {
    expect(usd({ amount: 189, personalAmount: 20, currency: 'EUR' }, { EUR: 1.1 })).toEqual(['207.90', '22.00'])
    expect(usd({ amount: 42.5, personalAmount: 2.5 })).toEqual(['42.50', '2.50'])
  })

  it('gives the card charge where there is one, with or without a rate', () => {
    // 20 of 189 is personal: 210.37 x 20 / 189 = 22.261...
    const hotel = { amount: 189, personalAmount: 20, currency: 'EUR', chargedUsd: 210.37 }
    expect(usd(hotel, { EUR: 1.1 })).toEqual(['210.37', '22.26'])
    expect(usd(hotel)).toEqual(['210.37', '22.26'])
  })

  it('leaves both blank with neither, rather than writing 0', () => {
    expect(usd({ amount: 10, currency: 'GBP' })).toEqual(['', ''])
  })
})
