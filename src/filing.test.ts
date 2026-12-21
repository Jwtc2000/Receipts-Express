import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NEW_REPORT, newReportName, pickReportFor } from './filing'
import type { Expense, Report } from './types'

const NOW = new Date(2026, 11, 21, 12).getTime()

function report(id: string, overrides: Partial<Report> = {}): Report {
  return { id, name: id, createdAt: NOW - 90 * 86_400_000, ...overrides }
}

function expense(reportId: string, date: string): Expense {
  return {
    id: `${reportId}-${date}`,
    reportId,
    position: 0,
    title: 't',
    merchant: 'm',
    amount: 1,
    currency: 'USD',
    date,
    category: 'Other',
    notes: '',
    createdAt: 1,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('pickReportFor', () => {
  it('files a receipt into the trip its date falls in', () => {
    const reports = [
      report('memphis', { startDate: '2026-12-14', endDate: '2026-12-17' }),
      report('toronto', { startDate: '2026-11-30', endDate: '2026-12-03' }),
    ]
    expect(pickReportFor(reports, [], '2026-12-15')).toBe('memphis')
    expect(pickReportFor(reports, [], '2026-12-01')).toBe('toronto')
  })

  it('takes a day or two either side, for the ride to the airport', () => {
    const reports = [report('memphis', { startDate: '2026-12-14', endDate: '2026-12-17' })]
    expect(pickReportFor(reports, [], '2026-12-12')).toBe('memphis')
    expect(pickReportFor(reports, [], '2026-12-19')).toBe('memphis')
    expect(pickReportFor(reports, [], '2026-12-20')).toBe(NEW_REPORT)
  })

  it("uses a report's receipts when it has no trip dates", () => {
    const reports = [report('undated', { startDate: '', endDate: '' })]
    const expenses = [expense('undated', '2026-12-08'), expense('undated', '2026-12-10')]
    expect(pickReportFor(reports, expenses, '2026-12-09')).toBe('undated')
  })

  it('leaves filed reports alone', () => {
    const reports = [report('done', { startDate: '2026-12-14', endDate: '2026-12-17', filedAt: NOW })]
    expect(pickReportFor(reports, [], '2026-12-15')).toBe(NEW_REPORT)
  })

  it('prefers the trip that started last when two overlap', () => {
    const reports = [
      report('month', { startDate: '2026-12-01', endDate: '2026-12-31' }),
      report('trip', { startDate: '2026-12-14', endDate: '2026-12-17' }),
    ]
    expect(pickReportFor(reports, [], '2026-12-15')).toBe('trip')
  })

  it('uses an empty report made lately for this trip, and today when the receipt has no date', () => {
    const reports = [report('fresh', { createdAt: NOW - 86_400_000, startDate: '', endDate: '' })]
    expect(pickReportFor(reports, [], '')).toBe('fresh')
  })

  it('makes a new report when nothing fits', () => {
    expect(pickReportFor([], [], '2026-12-15')).toBe(NEW_REPORT)
  })
})

describe('newReportName', () => {
  it('names the month of the receipt', () => {
    expect(newReportName('2026-12-15')).toBe('Expenses, December 2026')
  })
})
