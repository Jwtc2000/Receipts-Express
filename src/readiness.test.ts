import { describe, expect, it } from 'vitest'
import { expenseIssues, reportIssueLines } from './readiness'
import type { Expense } from './types'

function expense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 'e',
    reportId: 'r',
    position: 0,
    title: 't',
    merchant: 'm',
    amount: 10,
    currency: 'USD',
    date: '2026-12-14',
    category: 'Meals',
    notes: '',
    createdAt: 1,
    imageId: 'img',
    ...overrides,
  }
}

describe('expenseIssues', () => {
  it('finds nothing wrong with a complete expense', () => {
    expect(expenseIssues(expense(), {})).toEqual([])
  })

  it('names what is missing', () => {
    expect(expenseIssues(expense({ imageId: undefined, date: '', amount: 0, currency: 'CAD' }), {})).toEqual([
      'no-receipt',
      'no-date',
      'no-amount',
      'no-rate',
    ])
  })

  it('counts a set rate, whatever the case of the code', () => {
    expect(expenseIssues(expense({ currency: 'cad' }), { exchangeRates: { CAD: 0.72 } })).toEqual([])
  })
})

describe('reportIssueLines', () => {
  it('asks for no rate where the card charge was entered', () => {
    const charged = expense({ currency: 'EUR', chargedUsd: 12.1 })
    expect(expenseIssues(charged, {})).toEqual([])
    expect(reportIssueLines({}, [charged])).toEqual([])
    expect(reportIssueLines({}, [charged, expense({ id: 'b', currency: 'EUR' })])).toEqual([
      'EUR has no exchange rate, so the USD total leaves out 1 EUR expense',
    ])
  })

  it('sums the issues for the export menu', () => {
    const lines = reportIssueLines({ exchangeRates: { EUR: 1.1 } }, [
      expense({ date: '' }),
      expense({ id: 'b', imageId: undefined }),
      expense({ id: 'c', imageId: undefined, currency: 'GBP' }),
      expense({ id: 'd', currency: 'EUR' }),
    ])
    expect(lines).toEqual([
      '1 expense has no date',
      '2 expenses have no receipt',
      'GBP has no exchange rate, so the USD total leaves it out',
    ])
  })

  it('is empty for a report ready to go', () => {
    expect(reportIssueLines({}, [expense()])).toEqual([])
  })

  it('says when an allowance with no currency is counted against foreign meals', () => {
    const line = 'The meal allowance has no currency set. Add one in the report menu'
    const report = { exchangeRates: { CAD: 0.72 }, dailyMealAllowance: 60 }
    expect(reportIssueLines(report, [expense({ currency: 'CAD' })])).toEqual([line])
    expect(reportIssueLines(report, [expense()])).toEqual([])
    expect(reportIssueLines({ ...report, mealAllowanceCurrency: 'USD' }, [expense({ currency: 'CAD' })])).toEqual([])
  })
})
