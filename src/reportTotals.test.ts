import { describe, expect, it } from 'vitest'
import { foodBalanceForDate, formatPersonalTotal } from './mealAllowance'
import { expenseUsd, reportTotals } from './reportTotals'
import { formatMoney, formatTotal, type Expense } from './types'

// Every expected figure here was worked out by hand, not with the app's code.
const expense = (overrides: Partial<Expense>): Expense => ({
  id: 'e',
  reportId: 'r',
  position: 0,
  title: 'T',
  merchant: 'M',
  amount: 10,
  currency: 'USD',
  date: '2026-12-14',
  category: 'Meals',
  notes: '',
  createdAt: 1,
  ...overrides,
})

describe('rounding', () => {
  it('rounds an exact half cent up, whatever floating point makes of it', () => {
    // 64.05 x 0.9 = 57.645 and 66.25 x 0.18 = 11.925.
    expect(expenseUsd(expense({ amount: 64.05, currency: 'CAD' }), { exchangeRates: { CAD: 0.9 } })).toBe('$57.65')
    expect(expenseUsd(expense({ amount: 66.25, currency: 'CAD' }), { exchangeRates: { CAD: 0.18 } })).toBe('$11.93')
  })

  it('prints totals that subtract to the business total', () => {
    // 64.05 x 0.9 + 10 = 67.645, less 3.
    expect(
      reportTotals({ exchangeRates: { CAD: 0.9 } }, [
        expense({ amount: 64.05, currency: 'CAD' }),
        expense({ amount: 10, personalAmount: 3 }),
      ]),
    ).toMatchObject({ spentUsd: '$67.65', personal: '$3.00', business: '$64.65' })
  })

  it('totals in US dollars what the rows add up to', () => {
    // 10.03 x 1.05 = 10.5315 a row.
    const rates = { exchangeRates: { EUR: 1.05 } }
    const rows = [1, 2, 3, 4].map(() => expense({ amount: 10.03, currency: 'EUR' }))
    expect(rows.map((e) => expenseUsd(e, rates))).toEqual(['$10.53', '$10.53', '$10.53', '$10.53'])
    // 4 x 10.53. Converted in one go, 40.12 x 1.05 = 42.126 was $42.13.
    expect(reportTotals(rates, rows)).toMatchObject({ spentUsd: '$42.12', business: '$42.12' })
  })

  it('never prints a negative zero', () => {
    expect(formatTotal([{ amount: -0.1, currency: 'USD' }, { amount: -0.2, currency: 'USD' }, { amount: 0.3, currency: 'USD' }])).toBe('$0.00')
    expect(formatMoney(-0.001, 'USD')).toBe('$0.00')
  })

  it('counts thousandths against an allowance in a currency that has them', () => {
    const meals = [1, 2, 3].map(() => expense({ amount: 1.665, currency: 'KWD' }))
    // 4.995 of 5. Rounded to hundredths it was 5.01, and over.
    expect(foodBalanceForDate(meals, '2026-12-14', 5, 'KWD')).toMatchObject({ used: 4.995, remaining: 0.005, over: false })
  })
})

describe('refunds saved before 1.13.0', () => {
  it('come off the business total when they were saved as all personal', () => {
    const expenses = [expense({ amount: 100 }), expense({ amount: -40, personalAmount: -40 })]
    expect(reportTotals({}, expenses)).toMatchObject({ spent: '$60.00', personal: null, business: '$60.00' })
    expect(foodBalanceForDate(expenses, '2026-12-14', 75)).toMatchObject({ used: 60, over: false })
  })

  it('take their personal part off what the employee owes', () => {
    const expenses = [expense({ amount: 100, personalAmount: 40 }), expense({ amount: -50, personalAmount: -20 })]
    expect(formatPersonalTotal(expenses)).toBe('$20.00')
    expect(reportTotals({}, expenses)).toMatchObject({ spent: '$50.00', personal: '$20.00', business: '$30.00' })
  })
})

it('reads a blank currency as US dollars in every total', () => {
  expect(reportTotals({}, [expense({ currency: '' }), expense({ amount: 5 })])).toMatchObject({
    spent: '$15.00',
    business: '$15.00',
    missingRates: [],
  })
})

describe('a card charge', () => {
  const rates = { exchangeRates: { EUR: 1.1 } }
  const hotel = expense({ id: 'h', amount: 100, currency: 'EUR', category: 'Lodging', personalAmount: 25, chargedUsd: 113.37 })

  it('replaces the rate for its own expense only', () => {
    const taxi = expense({ id: 't', amount: 10, currency: 'EUR' })
    expect(expenseUsd(hotel, rates)).toBe('$113.37')
    expect(expenseUsd(taxi, rates)).toBe('$11.00')
    // 113.37 + 11; a quarter of 113.37 is 28.3425.
    expect(reportTotals(rates, [hotel, taxi])).toMatchObject({
      spentUsd: '$124.37',
      personal: '$28.34',
      business: '$96.03',
      rates: ['1 EUR = 1.1 USD'],
    })
  })

  it('needs no rate, and does not list one that was not used', () => {
    for (const report of [{}, rates]) {
      expect(reportTotals(report, [hotel])).toMatchObject({
        spentUsd: '$113.37',
        business: '$85.03',
        missingRates: [],
        rates: [],
        hasForeign: true,
      })
    }
  })

  it('says how many expenses are left out when others in the currency have a charge', () => {
    const taxi = expense({ id: 't', amount: 10, currency: 'EUR' })
    const tea = expense({ id: 'g', amount: 3, currency: 'GBP' })
    expect(reportTotals({}, [hotel, taxi, tea])).toMatchObject({
      partialUsd: '$85.03',
      missingRates: ['EUR', 'GBP'],
      leftOut: ['1 EUR expense', 'GBP'],
    })
  })

  it('counts against a meal allowance in another currency', () => {
    const lunch = expense({ amount: 40, currency: 'EUR', personalAmount: 10, chargedUsd: 45.55 })
    const snack = expense({ amount: 5, currency: 'EUR' })
    const used = (meals: Expense[], currency: string | undefined, r?: Record<string, number>) =>
      foodBalanceForDate(meals, '2026-12-14', 60, currency, r)
    // 45.55 less a quarter, 11.39.
    expect(used([lunch], 'USD')).toMatchObject({ used: 34.16, missingRates: [] })
    expect(used([lunch, snack], 'USD', { EUR: 1.1 })).toMatchObject({ used: 39.66 })
    expect(used([lunch, snack], 'USD')).toMatchObject({ missingRates: ['EUR'] })
    expect(used([lunch], 'GBP', { GBP: 1.25 })).toMatchObject({ used: 27.33 })
    expect(used([lunch], 'GBP')).toMatchObject({ missingRates: ['GBP'] })
    // In the allowance's own currency there is nothing to convert.
    expect(used([lunch], 'EUR')).toMatchObject({ used: 30 })
    expect(used([lunch], undefined)).toMatchObject({ used: 30, currency: 'EUR' })
  })

  it('is passed over where it cannot belong to the amount', () => {
    for (const odd of [
      { chargedUsd: 0 },
      { chargedUsd: -5 },
      { chargedUsd: Number.NaN },
      { chargedUsd: 5, amount: -10 },
    ]) {
      const e = expense({ amount: 10, currency: 'EUR', ...odd })
      expect(expenseUsd(e, rates)).toBe(e.amount < 0 ? '-$11.00' : '$11.00')
    }
    expect(expenseUsd(expense({ amount: 10, chargedUsd: 99 }), rates)).toBe('$10.00')
  })
})
