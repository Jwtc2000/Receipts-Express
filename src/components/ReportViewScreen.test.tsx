// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { resetFakeIndexedDB } from '../test/idb-reset'
import { SAMPLE_EXPENSES, SAMPLE_REPORT } from '../test/sampleReport'
import { formatMoney, formatTotal } from '../types'

// The report screen, rendered whole against a fake IndexedDB holding the
// invented sample report. Only the edges are replaced: the PDF builder (its
// own output is pinned in pdf.test.ts) and the share sheet, which is where a
// file leaves the app. The CSV is built for real.
//
// Selectors go by what a person sees and hears (roles and names), and no test
// here depends on the order the expenses are listed in, so that a change to
// how the list is sorted does not break them.

const { exportReportPdf, shareOrDownloadFile } = vi.hoisted(() => ({
  exportReportPdf: vi.fn(),
  shareOrDownloadFile: vi.fn(),
}))
vi.mock('../pdf', () => ({ exportReportPdf }))
vi.mock('../share', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../share')>()),
  shareOrDownloadFile,
}))

beforeEach(() => {
  resetFakeIndexedDB()
  exportReportPdf.mockReset().mockResolvedValue(true)
  shareOrDownloadFile.mockReset().mockResolvedValue(true)
  URL.createObjectURL = vi.fn((b: Blob) => `blob:thumb-${(b as Blob).size}`)
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  // @ts-expect-error -- jsdom has neither; added above
  delete URL.createObjectURL
  // @ts-expect-error -- same
  delete URL.revokeObjectURL
})

async function renderReport({ reports = [SAMPLE_REPORT], expenses = SAMPLE_EXPENSES } = {}) {
  const db = await import('../db')
  for (const r of reports) await db.saveReport(r)
  await db.saveExpenses(expenses)
  const { default: ReportView } = await import('./ReportView')
  const props = { reportId: SAMPLE_REPORT.id, onBack: vi.fn(), onAddExpense: vi.fn(), onEditExpense: vi.fn(), onDeleted: vi.fn() }
  const view = render(<ReportView {...props} />)
  await screen.findByRole('heading', { level: 1, name: /^Sample regional visit/ })
  // The list is filled in after the report itself.
  await screen.findAllByText('Travel adapter')
  return { db, props, ...view }
}

/** The parts of a mixed-currency total, in an order that doesn't depend on the list's. */
const totalParts = (total: string) => total.split(' + ').sort()
const shownTotal = () => totalParts(document.querySelector('.report-summary-bar strong')?.textContent ?? '')
const menuButton = () => screen.getByRole('button', { name: /^(report )?menu$/i })

describe('the report screen', () => {
  it("shows the report's name, how many expenses it has and their total", async () => {
    await renderReport()
    expect(screen.getByText(/^8 expenses/)).toBeInTheDocument()
    expect(shownTotal()).toEqual(totalParts(formatTotal(SAMPLE_EXPENSES)))
    expect(screen.getByRole('heading', { level: 3, name: 'Flight' })).toBeInTheDocument()
  })

  it('says how much the employee owes the card company for personal portions', async () => {
    await renderReport()
    expect(screen.getByText(/Personal charges to repay/)).toBeInTheDocument()
  })

  it('shows each amount in its own currency', async () => {
    await renderReport()
    const hotel = screen.getByRole('button', { name: 'Hotel' }).closest('.expense-card') as HTMLElement
    expect(within(hotel).getByText(formatMoney(189, 'EUR'))).toBeInTheDocument()
  })

  it('opens an expense from its title', async () => {
    const { props } = await renderReport()
    fireEvent.click(screen.getByRole('button', { name: 'Flight' }))
    expect(props.onEditExpense).toHaveBeenCalledWith('s1')
  })

  it('goes back when the report no longer exists', async () => {
    const { default: ReportView } = await import('./ReportView')
    const onBack = vi.fn()
    render(<ReportView reportId="gone" onBack={onBack} onAddExpense={vi.fn()} onEditExpense={vi.fn()} onDeleted={vi.fn()} />)
    await waitFor(() => expect(onBack).toHaveBeenCalled())
  })

  it('invites a first scan when the report is empty, with nothing to export', async () => {
    const db = await import('../db')
    await db.saveReport(SAMPLE_REPORT)
    const { default: ReportView } = await import('./ReportView')
    const onAddExpense = vi.fn()
    render(<ReportView reportId={SAMPLE_REPORT.id} onBack={vi.fn()} onAddExpense={onAddExpense} onEditExpense={vi.fn()} onDeleted={vi.fn()} />)
    expect(await screen.findByText('No expenses yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /add expense/i }))
    expect(onAddExpense).toHaveBeenCalled()
  })

  it('shows a receipt thumbnail, and lets go of it when the screen closes', async () => {
    const db = await import('../db')
    await db.saveImage({ id: 'img-1', blob: new Blob(['receipt photo']) })
    const { container, unmount } = await renderReport({
      expenses: SAMPLE_EXPENSES.map((e) => (e.id === 's1' ? { ...e, imageId: 'img-1' } : e)),
    })
    await waitFor(() => expect(container.querySelector('img.expense-thumb')).not.toBeNull())
    const src = container.querySelector('img.expense-thumb')!.getAttribute('src')
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(src)
  })
})

describe('exporting', () => {
  async function openExportMenu() {
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    return screen.findByRole('button', { name: 'Export as PDF' })
  }

  it('builds the PDF from the report and every expense in it', async () => {
    await renderReport()
    fireEvent.click(await openExportMenu())
    await waitFor(() => expect(exportReportPdf).toHaveBeenCalledTimes(1))
    const [report, expenses] = exportReportPdf.mock.calls[0]
    expect(report).toMatchObject({ id: SAMPLE_REPORT.id, name: SAMPLE_REPORT.name })
    expect(expenses.map((e: { id: string }) => e.id).sort()).toEqual(SAMPLE_EXPENSES.map((e) => e.id).sort())
  })

  it('shows the export is under way, and allows no second one meanwhile', async () => {
    await renderReport()
    let finish!: (handedOver: boolean) => void
    exportReportPdf.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    fireEvent.click(await openExportMenu())
    const busy = await screen.findByRole('button', { name: 'Exporting PDF…' })
    expect(busy).toBeDisabled()
    await act(async () => finish(true))
    expect(await screen.findByRole('button', { name: 'Export' })).toBeEnabled()
  })

  // A swallowed failure looks the same as success.
  it('says so when the PDF could not be made, until dismissed', async () => {
    await renderReport()
    exportReportPdf.mockRejectedValue(new Error('out of memory'))
    fireEvent.click(await openExportMenu())
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Couldn't create the PDF/)
    fireEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('hands a CSV of every expense to the share sheet, named after the report', async () => {
    await renderReport()
    await openExportMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Export as CSV' }))
    await waitFor(() => expect(shareOrDownloadFile).toHaveBeenCalledTimes(1))
    const [file] = shareOrDownloadFile.mock.calls[0] as [File]
    expect(file.name).toBe('Sample_regional_visit.csv')
    const lines = (await file.text()).replace(/^\uFEFF/, '').split('\r\n')
    expect(lines).toHaveLength(1 + SAMPLE_EXPENSES.length)
    expect(lines.some((l) => l.includes('Travel adapter'))).toBe(true)
  })

  it('says so when the CSV could not be made', async () => {
    await renderReport()
    shareOrDownloadFile.mockRejectedValue(new Error('share failed'))
    await openExportMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Export as CSV' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't create the CSV/)
  })
})

describe('searching the report', () => {
  it('narrows the list to what matches, and says how many', async () => {
    await renderReport()
    fireEvent.click(screen.getByRole('button', { name: 'Search expenses' }))
    fireEvent.change(screen.getByRole('textbox', { name: /search expenses in this report/i }), {
      target: { value: 'Roasters' },
    })
    expect(screen.getByText(/1 of 8 matches/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Coffee' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Flight' })).toBeNull()
  })

  it('says when nothing matches, and closing the search brings everything back', async () => {
    await renderReport()
    fireEvent.click(screen.getByRole('button', { name: 'Search expenses' }))
    fireEvent.change(screen.getByRole('textbox', { name: /search expenses in this report/i }), {
      target: { value: 'nothing like this' },
    })
    expect(screen.getByText('No matches')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }))
    expect(screen.getByRole('button', { name: 'Flight' })).toBeInTheDocument()
  })
})

describe('renaming the report', () => {
  it('saves the new name', async () => {
    const { db } = await renderReport()
    fireEvent.click(screen.getByRole('button', { name: /\(rename\)$/ }))
    const input = screen.getByRole('textbox', { name: 'Report name' })
    fireEvent.change(input, { target: { value: '  Sample visit, renamed  ' } })
    fireEvent.submit(input.closest('form')!)
    expect(await screen.findByRole('heading', { level: 1, name: /^Sample visit, renamed/ })).toBeInTheDocument()
    await waitFor(async () => expect((await db.getReport(SAMPLE_REPORT.id))?.name).toBe('Sample visit, renamed'))
  })

  it('keeps the old name when the new one is blank', async () => {
    const { db } = await renderReport()
    fireEvent.click(screen.getByRole('button', { name: /\(rename\)$/ }))
    const input = screen.getByRole('textbox', { name: 'Report name' })
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.blur(input)
    expect(await screen.findByRole('heading', { level: 1, name: /^Sample regional visit/ })).toBeInTheDocument()
    expect((await db.getReport(SAMPLE_REPORT.id))?.name).toBe(SAMPLE_REPORT.name)
  })
})

describe('a report changed in another tab', () => {
  // The whole record was written back from this screen's copy, which undid the
  // other tab's change, or brought back a report deleted there.
  it('keeps the other change when this tab records an export', async () => {
    const { db } = await renderReport()
    await db.updateReport(SAMPLE_REPORT.id, (r) => ({ ...r, name: 'Renamed elsewhere' }))
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    fireEvent.click(screen.getByRole('button', { name: /export as pdf/i }))
    await waitFor(async () => expect((await db.getReport(SAMPLE_REPORT.id))?.exportedAt).toBeDefined())
    expect((await db.getReport(SAMPLE_REPORT.id))?.name).toBe('Renamed elsewhere')
  })

  it('stays deleted, and this tab goes back to the list', async () => {
    const { db, props } = await renderReport()
    await db.deleteReport(SAMPLE_REPORT.id)
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    fireEvent.click(screen.getByRole('button', { name: /export as pdf/i }))
    await waitFor(() => expect(props.onBack).toHaveBeenCalled())
    expect(await db.listReports()).toEqual([])
  })
})

describe('the report menu', () => {
  async function openMenu() {
    fireEvent.click(menuButton())
    return screen.findByRole('dialog', { name: 'Report Menu' })
  }
  const stored = async (db: typeof import('../db')) => (await db.getReport(SAMPLE_REPORT.id))!

  it('saves an exchange rate when the field is left, and shows the USD total with it', async () => {
    const { db } = await renderReport()
    const menu = await openMenu()
    // The sample has a EUR rate and none for GBP.
    expect(within(menu).getByText(/excludes GBP/)).toBeInTheDocument()
    const gbp = within(menu).getByLabelText('1 GBP =')
    fireEvent.change(gbp, { target: { value: '1.25' } })
    fireEvent.blur(gbp)
    await waitFor(async () => expect((await stored(db)).exchangeRates).toEqual({ EUR: 1.1, GBP: 1.25 }))
    expect(within(menu).queryByText(/excludes GBP/)).toBeNull()
  })

  it('clears a rate rather than storing 0', async () => {
    const { db } = await renderReport()
    const menu = await openMenu()
    const eur = within(menu).getByLabelText('1 EUR =')
    expect(eur).toHaveValue(1.1)
    fireEvent.change(eur, { target: { value: '0' } })
    fireEvent.blur(eur)
    await waitFor(async () => expect((await stored(db)).exchangeRates).toEqual({}))
  })

  // Each save writes the whole report. Two started together, as a rate and
  // the allowance are when the drawer closes, used to have the second put
  // the first one's field back.
  it('keeps both of two changes saved one straight after the other', async () => {
    const { db } = await renderReport()
    const menu = await openMenu()
    const gbp = within(menu).getByLabelText('1 GBP =')
    const allowance = within(menu).getByLabelText('Daily meal allowance')
    fireEvent.change(gbp, { target: { value: '1.3' } })
    fireEvent.change(allowance, { target: { value: '65' } })
    fireEvent.blur(gbp)
    fireEvent.blur(allowance)
    await waitFor(async () => {
      const r = await stored(db)
      expect(r.exchangeRates?.GBP).toBe(1.3)
      expect(r.dailyMealAllowance).toBe(65)
    })
  })

  it("leaves an older allowance's currency alone until a code is typed", async () => {
    const { db } = await renderReport()
    const menu = await openMenu()
    const currency = within(menu).getByLabelText('Allowance currency')
    expect(currency).toHaveValue('')
    fireEvent.change(currency, { target: { value: 'us' } })
    fireEvent.blur(currency)
    expect(await within(menu).findByRole('alert')).toBeInTheDocument()
    expect(await stored(db)).not.toHaveProperty('mealAllowanceCurrency')
    fireEvent.change(currency, { target: { value: 'usd' } })
    fireEvent.blur(currency)
    await waitFor(async () => expect((await stored(db)).mealAllowanceCurrency).toBe('USD'))
    expect(within(menu).queryByRole('alert')).toBeNull()
  })

  it('saves the trip dates, keeping the end no earlier than the start', async () => {
    const { db } = await renderReport()
    const menu = await openMenu()
    const start = within(menu).getByLabelText('Trip start')
    const end = within(menu).getByLabelText('Trip end')
    fireEvent.change(end, { target: { value: '2026-09-20' } })
    fireEvent.change(start, { target: { value: '2026-09-25' } })
    expect(end).toHaveValue('2026-09-25')
    fireEvent.blur(start)
    await waitFor(async () => expect(await stored(db)).toMatchObject({ startDate: '2026-09-25', endDate: '2026-09-25' }))
  })

  it('does not save a trip date with a year that cannot be right, and says why', async () => {
    const { db } = await renderReport()
    const menu = await openMenu()
    const start = within(menu).getByLabelText('Trip start')
    fireEvent.change(start, { target: { value: '20266-09-14' } })
    fireEvent.blur(start)
    expect(await within(menu).findByRole('alert')).toBeInTheDocument()
    expect(start).toHaveAttribute('aria-invalid', 'true')
    expect((await stored(db)).startDate).toBe(SAMPLE_REPORT.startDate)
  })

  it('asks before closing over a trip date it cannot save, and stays open on "no"', async () => {
    await renderReport()
    const menu = await openMenu()
    fireEvent.change(within(menu).getByLabelText('Trip start'), { target: { value: '20266-09-14' } })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(within(menu).getByRole('button', { name: 'Close menu' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/keep the trip dates already saved/))
    expect(screen.getByRole('dialog', { name: 'Report Menu' })).toBeInTheDocument()
    expect(within(menu).getByRole('alert')).toBeInTheDocument()

    confirm.mockReturnValue(true)
    fireEvent.click(within(menu).getByRole('button', { name: 'Close menu' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Report Menu' })).toBeNull())
  })

  it('charges the report to a saved project', async () => {
    localStorage.setItem('br.profile', JSON.stringify({ projects: ['PRJ-SAMPLE-9', 'PRJ-EXAMPLE-2'], projectNumber: 'PRJ-SAMPLE-9' }))
    try {
      const { db } = await renderReport()
      const menu = await openMenu()
      fireEvent.change(within(menu).getByLabelText('Charge to'), { target: { value: 'PRJ-EXAMPLE-2' } })
      await waitFor(async () => expect((await stored(db)).projectNumber).toBe('PRJ-EXAMPLE-2'))
    } finally {
      localStorage.removeItem('br.profile')
    }
  })
})

describe('renaming a report', () => {
  it('keeps the old name when Escape is pressed', async () => {
    const { db } = await renderReport()
    fireEvent.click(screen.getByRole('button', { name: /\(rename\)/ }))
    const input = screen.getByRole('textbox', { name: 'Report name' })
    fireEvent.change(input, { target: { value: 'Not this' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.blur(input)
    expect(await screen.findByRole('heading', { level: 1, name: /^Sample regional visit/ })).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 20))
    expect((await db.getReport(SAMPLE_REPORT.id))?.name).toBe(SAMPLE_REPORT.name)
  })
})
