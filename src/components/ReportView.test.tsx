// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { resetFakeIndexedDB } from '../test/idb-reset'
import { SAMPLE_EXPENSES, SAMPLE_REPORT } from '../test/sampleReport'

const { shareOrDownloadFile } = vi.hoisted(() => ({ shareOrDownloadFile: vi.fn() }))
vi.mock('../share', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../share')>()),
  shareOrDownloadFile,
}))

beforeEach(() => {
  resetFakeIndexedDB()
  shareOrDownloadFile.mockReset()
  shareOrDownloadFile.mockResolvedValue(true)
})

afterEach(() => {
  cleanup()
})

async function renderReport(overrides: { onEditExpense?: () => void; onDeleted?: () => void } = {}) {
  const db = await import('../db')
  await db.saveReport(SAMPLE_REPORT)
  await db.saveExpenses(SAMPLE_EXPENSES)
  const { default: ReportView } = await import('./ReportView')
  const props = {
    reportId: SAMPLE_REPORT.id,
    onBack: vi.fn(),
    onAddExpense: vi.fn(),
    onEditExpense: overrides.onEditExpense ?? vi.fn(),
    onDeleted: overrides.onDeleted ?? vi.fn(),
  }
  render(<ReportView {...props} />)
  await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
  return { db, props }
}

const cardTitles = () =>
  Array.from(document.querySelectorAll('.expense-open-label')).map((el) => el.textContent)

describe('the report screen', () => {
  it('shows the name in full as the heading, and the trip under it', async () => {
    await renderReport()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sample regional visit')
    expect(document.querySelector('.report-details')).toHaveTextContent(/Sep 14 – 16(, 2026)? · Meals 50\/day · PRJ-SAMPLE-9/)
  })

  // Jordan kept hitting the arrows by accident and losing track of the
  // order. The order is the receipts' own: date, then time.
  it('has no move arrows, and lists expenses by date with undated ones last', async () => {
    await renderReport()
    expect(screen.queryByRole('button', { name: /move (up|down)/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /move to another report/i })).toBeNull()
    expect(cardTitles()).toEqual(['Flight', 'Breakfast', 'Dinner', 'Lunch', 'Hotel', 'Coffee', 'Lunch', 'Travel adapter'])
    const undated = document.querySelector('.day-divider.undated')
    expect(undated).toHaveTextContent('No date')
  })

  it('gives each day its own header colour', async () => {
    await renderReport()
    const days = [...document.querySelectorAll<HTMLElement>('.day-divider:not(.undated)')]
    expect(days.length).toBeGreaterThan(1)
    expect(new Set(days.map((d) => d.style.background)).size).toBe(days.length)
    for (const d of days) expect(d.style.color).toBe('rgb(255, 255, 255)')
  })

  it('orders a day by the time on each receipt', async () => {
    const db = await import('../db')
    await db.saveReport(SAMPLE_REPORT)
    await db.saveExpenses([
      { ...SAMPLE_EXPENSES[2], id: 'late', title: 'Late dinner', time: '21:15', position: 0 },
      { ...SAMPLE_EXPENSES[2], id: 'early', title: 'Early coffee', time: '06:40', position: 1 },
    ])
    const { default: ReportView } = await import('./ReportView')
    render(<ReportView reportId={SAMPLE_REPORT.id} onBack={vi.fn()} onAddExpense={vi.fn()} onEditExpense={vi.fn()} onDeleted={vi.fn()} />)
    await screen.findByText('Late dinner')
    expect(cardTitles()).toEqual(['Early coffee', 'Late dinner'])
  })

  it('flags what an expense is missing', async () => {
    await renderReport()
    const adapter = screen.getByText('Travel adapter').closest('.expense-card') as HTMLElement
    expect(within(adapter).getByText('No date')).toBeInTheDocument()
    expect(within(adapter).getByText('No receipt')).toBeInTheDocument()
    const coffee = screen.getByText('Coffee').closest('.expense-card') as HTMLElement
    expect(within(coffee).getByText('No exchange rate')).toBeInTheDocument()
  })

  it('shows the USD total in the summary bar, and which rate it still needs', async () => {
    await renderReport()
    expect(document.querySelector('.usd-line')).toHaveTextContent('USD total needs a rate for GBP')
  })

  it('lists what is missing before export, and records the export once the file is handed over', async () => {
    const { db } = await renderReport()
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    expect(screen.getByText('Before you export')).toBeInTheDocument()
    expect(screen.getByText('1 expense has no date')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Export as CSV' }))
    await waitFor(() => expect(shareOrDownloadFile).toHaveBeenCalled())
    await waitFor(async () => expect((await db.getReport(SAMPLE_REPORT.id))?.exportedAt).toEqual(expect.any(Number)))
    expect(await screen.findByText(/^Exported /)).toBeInTheDocument()
  })

  it('does not record an export the person cancelled', async () => {
    shareOrDownloadFile.mockResolvedValue(false)
    const { db } = await renderReport()
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    fireEvent.click(screen.getByRole('button', { name: 'Export as CSV' }))
    await waitFor(() => expect(shareOrDownloadFile).toHaveBeenCalled())
    expect((await db.getReport(SAMPLE_REPORT.id))?.exportedAt).toBeUndefined()
  })

  it('marks the report filed from its menu', async () => {
    const { db } = await renderReport()
    fireEvent.click(screen.getByRole('button', { name: 'Report menu' }))
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Filed' }))
    await waitFor(async () => expect((await db.getReport(SAMPLE_REPORT.id))?.filedAt).toEqual(expect.any(Number)))
  })

  it('deletes the report from its menu without asking, and Undo puts all of it back', async () => {
    const onDeleted = vi.fn()
    const confirm = vi.spyOn(window, 'confirm')
    const { db } = await renderReport({ onDeleted })
    fireEvent.click(screen.getByRole('button', { name: 'Report menu' }))
    fireEvent.click(await screen.findByRole('button', { name: /delete report/i }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(confirm).not.toHaveBeenCalled()
    expect(await db.getReport(SAMPLE_REPORT.id)).toBeUndefined()
    expect(await db.listExpenses(SAMPLE_REPORT.id)).toEqual([])

    const [message, undo] = onDeleted.mock.calls[0] as [string, () => Promise<void>]
    expect(message).toBe('Deleted "Sample regional visit"')
    await undo()
    expect(await db.getReport(SAMPLE_REPORT.id)).toEqual(SAMPLE_REPORT)
    expect(await db.listExpenses(SAMPLE_REPORT.id)).toHaveLength(SAMPLE_EXPENSES.length)
    confirm.mockRestore()
  })

  it('leaves blank trip dates blank when the menu opens and closes', async () => {
    const db = await import('../db')
    await db.saveReport({ ...SAMPLE_REPORT, startDate: '', endDate: '' })
    const { default: ReportView } = await import('./ReportView')
    render(<ReportView reportId={SAMPLE_REPORT.id} onBack={vi.fn()} onAddExpense={vi.fn()} onEditExpense={vi.fn()} onDeleted={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Report menu' }))
    expect(await screen.findByLabelText('Trip start')).toHaveValue('')
    fireEvent.blur(screen.getByLabelText('Trip start'))
    await new Promise((r) => setTimeout(r, 20))
    expect((await db.getReport(SAMPLE_REPORT.id))?.startDate).toBe('')
  })
})
