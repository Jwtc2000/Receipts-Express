// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { resetFakeIndexedDB } from './test/idb-reset'
import { SAMPLE_EXPENSES, SAMPLE_REPORT } from './test/sampleReport'

beforeEach(() => {
  resetFakeIndexedDB()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function renderApp() {
  const db = await import('./db')
  await db.saveReport(SAMPLE_REPORT)
  await db.saveExpenses(SAMPLE_EXPENSES)
  const { default: App } = await import('./App')
  render(<App />)
  return db
}

/**
 * Taps a button once more as soon as a delete's records are gone, before the
 * screen hears of it: where a second tap on a slow phone lands.
 */
function tapAgainOnceDeleted(button: HTMLElement, store: string) {
  const real = IDBDatabase.prototype.transaction
  const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    const tx = real.apply(this, args as Parameters<typeof real>)
    if (args[1] === 'readwrite' && [args[0]].flat().includes(store)) {
      spy.mockRestore()
      tx.addEventListener('complete', () => fireEvent.click(button))
    }
    return tx
  })
}

/** The browser's Back, and the popstate it fires once it has moved. */
async function browserBack() {
  // A menu is on the screen a moment before its history entry is made. A Back
  // in between is cancelled by that entry, and its popstate never comes.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  await act(async () => {
    window.history.back()
    await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
  })
}

describe('Back and the address bar', () => {
  // Back used to leave the app: it kept no history entries of its own.
  it('goes back one screen, not out of the app', async () => {
    await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    expect(window.location.hash).toBe(`#/report/${SAMPLE_REPORT.id}`)

    await browserBack()
    await waitFor(() => expect(window.location.hash).toBe('#/'))
    expect(await screen.findByRole('button', { name: /scan receipt/i })).toBeInTheDocument()
  })

  it('opens the screen in the address after a reload, with home behind it', async () => {
    window.history.replaceState(null, '', `/#/report/${SAMPLE_REPORT.id}`)
    await renderApp()
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    await browserBack()
    expect(await screen.findByRole('button', { name: /scan receipt/i })).toBeInTheDocument()
  })

  // A reload (or an app update) on a report used to push home and the report
  // again on top of the history it already had, so Back needed one more press
  // for every reload before it left the app.
  it('adds no history entries when the app reloads on a screen', async () => {
    window.history.replaceState(null, '', '/#/')
    window.history.pushState({ rxIndex: 1 }, '', `/#/report/${SAMPLE_REPORT.id}`)
    const length = window.history.length
    await renderApp()
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    expect(window.history.length).toBe(length)

    await browserBack()
    await waitFor(() => expect(window.location.hash).toBe('#/'))
    expect(await screen.findByRole('button', { name: /scan receipt/i })).toBeInTheDocument()
  })

  it("uses the browser's own Back for the app's back button, so Forward still works", async () => {
    await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    const back = vi.spyOn(window.history, 'back')
    fireEvent.click(screen.getByRole('button', { name: 'Back to reports' }))
    expect(back).toHaveBeenCalled()
  })

  it('asks before Back leaves an expense with unsaved changes, and stays when told to', async () => {
    await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    fireEvent.click(await screen.findByRole('button', { name: /add expense/i }))
    const amount = await screen.findByLabelText('Amount')
    fireEvent.change(amount, { target: { value: '12' } })

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await browserBack()
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/^Discard this expense/))
    expect(screen.getByLabelText('Amount')).toHaveValue(12)
    expect(window.location.hash).toBe(`#/report/${SAMPLE_REPORT.id}/new`)
  })
})

describe('Back over something open on the screen', () => {
  const openReport = async () => {
    await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
  }
  const settle = () => act(() => new Promise((r) => setTimeout(r, 50)))

  // On the home screen it left the app altogether.
  it('closes the menu on the home screen and stays there', async () => {
    vi.stubGlobal('__APP_VERSION__', '1.0.0')
    vi.stubGlobal('__COMMIT_HASH__', 'test')
    await renderApp()
    fireEvent.click(await screen.findByRole('button', { name: 'Menu' }))
    await screen.findByRole('dialog', { name: 'Menu' })
    await browserBack()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull())
    expect(window.location.hash).toBe('#/')
    expect(screen.getByText(SAMPLE_REPORT.name)).toBeInTheDocument()
  })

  it("closes the report's menu first, and leaves the report on the next one", async () => {
    await openReport()
    fireEvent.click(screen.getByRole('button', { name: 'Report menu' }))
    await screen.findByRole('dialog', { name: 'Report Menu' })
    await browserBack()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Report Menu' })).toBeNull())
    expect(window.location.hash).toBe(`#/report/${SAMPLE_REPORT.id}`)
    await browserBack()
    expect(await screen.findByRole('button', { name: /scan receipt/i })).toBeInTheDocument()
  })

  it('needs one Back, not two, once the menu was closed by its own button', async () => {
    await openReport()
    for (let i = 0; i < 2; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'Report menu' }))
      const menu = await screen.findByRole('dialog', { name: 'Report Menu' })
      fireEvent.click(within(menu).getByRole('button', { name: /close/i }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Report Menu' })).toBeNull())
    }
    await browserBack()
    expect(await screen.findByRole('button', { name: /scan receipt/i })).toBeInTheDocument()
    expect(window.location.hash).toBe('#/')
  })

  it('leaves no trace of a menu on the way to the next screen and back', async () => {
    await openReport()
    fireEvent.click(screen.getByRole('button', { name: 'Report menu' }))
    const menu = await screen.findByRole('dialog', { name: 'Report Menu' })
    fireEvent.click(within(menu).getByRole('button', { name: /close/i }))
    fireEvent.click(await screen.findByRole('button', { name: /add expense/i }))
    await screen.findByLabelText('Amount')
    await browserBack()
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    await browserBack()
    expect(await screen.findByRole('button', { name: /scan receipt/i })).toBeInTheDocument()
  })

  it('goes home after Delete report in its menu, with nothing of the report behind it', async () => {
    window.history.replaceState(null, '', `/#/report/${SAMPLE_REPORT.id}`)
    await renderApp()
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    fireEvent.click(screen.getByRole('button', { name: 'Report menu' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete report' }))
    expect(await screen.findByRole('button', { name: /scan receipt/i })).toBeInTheDocument()
    await settle()
    expect(window.location.hash).toBe('#/')
  })

  it('keeps the menu open over a trip date that cannot be saved, and asks again next time', async () => {
    await openReport()
    fireEvent.click(screen.getByRole('button', { name: 'Report menu' }))
    const menu = await screen.findByRole('dialog', { name: 'Report Menu' })
    fireEvent.change(within(menu).getAllByLabelText(/start|from/i)[0], { target: { value: '0026-07-01' } })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await browserBack()
    await browserBack()
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('dialog', { name: 'Report Menu' })).toBeInTheDocument()
    expect(window.location.hash).toBe(`#/report/${SAMPLE_REPORT.id}`)
  })
})

describe('An address that names the wrong report', () => {
  // Forward after deleting a report, or a reopened tab, can open a new
  // expense for a report that is gone. Saved there, the expense belonged to
  // no report: it never showed, and a restore left it out.
  it('saves into a new report when the one in the address no longer exists', async () => {
    window.history.replaceState(null, '', '/#/report/gone-report/new')
    const db = await renderApp()
    fireEvent.change(await screen.findByLabelText('Amount'), { target: { value: '12' } })
    fireEvent.change(screen.getByLabelText('Merchant'), { target: { value: 'Sample Cafe' } })
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'USD' } })
    fireEvent.click(screen.getByRole('button', { name: /^save expense$/i }))
    await waitFor(async () => expect((await db.listAllExpenses()).length).toBe(SAMPLE_EXPENSES.length + 1))
    const reports = await db.listReports()
    const added = (await db.listAllExpenses()).find((e) => !SAMPLE_EXPENSES.some((s) => s.id === e.id))!
    expect(reports.some((r) => r.id === added.reportId)).toBe(true)
  })

  it('keeps an expense in its own report when the address names another', async () => {
    const db = await import('./db')
    await db.saveReport({ ...SAMPLE_REPORT, id: 'other-report', name: 'Other trip' })
    const expense = SAMPLE_EXPENSES[0]
    window.history.replaceState(null, '', `/#/report/other-report/expense/${expense.id}`)
    await renderApp()
    await waitFor(() => expect(screen.getByLabelText('Amount')).toHaveValue(expense.amount))
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'checked' } })
    fireEvent.click(screen.getByRole('button', { name: /^save expense$/i }))
    await waitFor(async () => expect((await db.getExpense(expense.id))?.notes).toBe('checked'))
    expect((await db.getExpense(expense.id))?.reportId).toBe(SAMPLE_REPORT.id)
  })
})

describe('Adding many receipts', () => {
  const pick = (files: File[]) => fireEvent.change(screen.getByTestId('many-input'), { target: { files } })
  const photo = (name: string) => new File([name], name, { type: 'image/jpeg' })

  it('opens one file in the editor, to be reviewed like any other scan', async () => {
    await renderApp()
    fireEvent.click(await screen.findByRole('button', { name: 'Add many' }))
    pick([photo('a.jpg')])
    expect(await screen.findByRole('heading', { name: 'New Expense' })).toBeInTheDocument()
  })

  // The second tap found the receipts gone, and its empty Undo took the place
  // of the one that could bring them back.
  it('puts every receipt back after Remove all is tapped twice', async () => {
    vi.doMock('./ocr', () => ({
      loadReader: () => Promise.resolve(),
      extractReceipt: vi.fn().mockResolvedValue({ merchant: 'Sample Cafe', total: 9, date: '2026-07-18', rawText: '' }),
      receiptFromText: vi.fn(),
    }))
    vi.doMock('./image', () => ({ compressImage: (file: File) => Promise.resolve(new Blob([file.name])) }))
    try {
      const db = await renderApp()
      fireEvent.click(await screen.findByRole('button', { name: 'Add many' }))
      pick([photo('a.jpg'), photo('b.jpg')])
      const remove = await screen.findByRole('button', { name: 'Remove all 2 again' })
      const added = (await db.listAllExpenses()).length
      expect(added).toBeGreaterThan(SAMPLE_EXPENSES.length)
      tapAgainOnceDeleted(remove, 'expenses')
      fireEvent.click(remove)
      await waitFor(() => expect(remove).not.toBeInTheDocument())
      await act(() => new Promise((r) => setTimeout(r, 60)))
      fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
      await waitFor(async () => expect((await db.listAllExpenses()).length).toBe(added))
    } finally {
      vi.doUnmock('./ocr')
      vi.doUnmock('./image')
    }
  })

  it('shows the list for several, asks before Back stops it, and stays when told to', async () => {
    vi.doMock('./ocr', () => ({ loadReader: () => new Promise(() => {}), extractReceipt: vi.fn(), receiptFromText: vi.fn() }))
    await renderApp()
    fireEvent.click(await screen.findByRole('button', { name: 'Add many' }))
    pick([photo('a.jpg'), photo('b.jpg')])
    expect(await screen.findByText('Reading receipt 1 of 2…')).toBeInTheDocument()

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await browserBack()
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/^Stop adding receipts/))
    expect(screen.getByText('Reading receipt 1 of 2…')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(await screen.findByRole('button', { name: 'Try again (2 receipts)' })).toBeInTheDocument()
    await browserBack()
    expect(await screen.findByRole('button', { name: /scan receipt/i })).toBeInTheDocument()
    expect(confirm).toHaveBeenCalledTimes(1)
    vi.doUnmock('./ocr')
  })
})

describe('A receipt taken while the save before it failed', () => {
  // "Save and scan next" opens the camera as it saves. When the save failed,
  // the new photo was held, and attached to whichever expense was opened next.
  async function failThenTakePhoto() {
    URL.createObjectURL = vi.fn(() => 'blob:photo')
    URL.revokeObjectURL = vi.fn()
    const image = await import('./image')
    const compress = vi.spyOn(image, 'compressImage').mockImplementation(async (file) => file)
    const db = await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    fireEvent.click(await screen.findByRole('button', { name: /add expense/i }))
    fireEvent.change(await screen.findByLabelText('Amount'), { target: { value: '12' } })
    fireEvent.change(screen.getByLabelText('Merchant'), { target: { value: 'First Cafe' } })
    vi.spyOn(db, 'saveExpenseWithImage').mockRejectedValueOnce(new DOMException('', 'QuotaExceededError'))
    fireEvent.click(screen.getByRole('button', { name: /save and scan next/i }))
    await screen.findByText(/storage is full/)
    const photo = new File(['next'], 'next.jpg', { type: 'image/jpeg' })
    fireEvent.change(screen.getByTestId('scan-input'), { target: { files: [photo] } })
    return { db, compress }
  }

  it('is not attached to another expense opened afterwards', async () => {
    const { compress } = await failThenTakePhoto()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await browserBack()
    fireEvent.click(await screen.findByText('Travel adapter'))
    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue('Travel adapter'))
    expect(compress).not.toHaveBeenCalled()
  })

  it('opens in the next editor once the first expense is saved', async () => {
    const { db, compress } = await failThenTakePhoto()
    fireEvent.click(screen.getByRole('button', { name: /^save expense$/i }))
    await waitFor(() => expect(compress).toHaveBeenCalledOnce())
    expect((await db.listAllExpenses()).some((e) => e.merchant === 'First Cafe')).toBe(true)
    expect(screen.getByLabelText('Merchant')).toHaveValue('')
  })
})

describe('Undo after a delete', () => {
  it('puts a deleted expense back on the report screen', async () => {
    await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    fireEvent.click(await screen.findByText('Travel adapter'))
    fireEvent.click(await screen.findByRole('button', { name: /delete expense/i }))
    expect(await screen.findByText('Deleted "Travel adapter"')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Travel adapter')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Travel adapter')).toBeInTheDocument()
  })
  // The second tap snapshotted a report that was already going, and its Undo
  // replaced the first one's: the report came back without its photos, or not
  // at all.
  it('puts back everything after Delete report is tapped twice', async () => {
    const db = await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    fireEvent.click(screen.getByRole('button', { name: 'Report menu' }))
    const button = await screen.findByRole('button', { name: /delete report/i })
    tapAgainOnceDeleted(button, 'reports')
    fireEvent.click(button)
    await waitFor(() => expect(button).not.toBeInTheDocument())
    // Long enough for a second delete to finish, were there one.
    await act(() => new Promise((r) => setTimeout(r, 60)))
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect(await db.listReports()).toHaveLength(1))
    expect(await db.listAllExpenses()).toHaveLength(SAMPLE_EXPENSES.length)
  })

  it('puts back an expense after Delete expense is tapped twice', async () => {
    const db = await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    fireEvent.click(await screen.findByText('Travel adapter'))
    const button = await screen.findByRole('button', { name: /delete expense/i })
    tapAgainOnceDeleted(button, 'expenses')
    fireEvent.click(button)
    await waitFor(() => expect(button).not.toBeInTheDocument())
    // Long enough for a second delete to finish, were there one.
    await act(() => new Promise((r) => setTimeout(r, 60)))
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect(await db.listAllExpenses()).toHaveLength(SAMPLE_EXPENSES.length))
  })

  it('keeps a half-typed new report when Undo puts another one back', async () => {
    await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    fireEvent.click(screen.getByRole('button', { name: 'Report menu' }))
    fireEvent.click(await screen.findByRole('button', { name: /delete report/i }))
    await screen.findByRole('button', { name: 'Undo' })
    fireEvent.click(await screen.findByRole('button', { name: /new report/i }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Report name' }), { target: { value: 'Next trip' } })
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText(SAMPLE_REPORT.name)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Report name' })).toHaveValue('Next trip')
  })
})

describe('Leaving a screen part-way through something', () => {
  it('saves what was typed in the report menu when Back is pressed', async () => {
    const db = await renderApp()
    fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
    await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
    fireEvent.click(screen.getByRole('button', { name: 'Report menu' }))
    const allowance = await screen.findByLabelText('Daily meal allowance')
    // Opening the drawer moves focus into it just after it is drawn. Wait for
    // that, or it can take the focus back from the field.
    const drawer = screen.getByRole('dialog')
    await waitFor(() => expect(drawer).toContainElement(document.activeElement as HTMLElement))
    allowance.focus()
    fireEvent.change(allowance, { target: { value: '91' } })
    await browserBack()
    await waitFor(async () => expect((await db.getReport(SAMPLE_REPORT.id))?.dailyMealAllowance).toBe(91))
  })

  // Shown for 7 seconds after a save, which is long enough to start the next
  // receipt under it.
  it("asks before the toast's Open leaves the next receipt behind", async () => {
    await renderApp()
    window.location.hash = '#/new'
    const fill = async (amount: string) => {
      fireEvent.change(await screen.findByLabelText('Amount'), { target: { value: amount } })
      fireEvent.change(screen.getByLabelText('Merchant'), { target: { value: 'Sample Cafe' } })
    }
    await fill('12')
    fireEvent.click(screen.getByRole('button', { name: /^save expense$/i }))
    await screen.findByRole('button', { name: 'Open' })
    // The toast can show while the saved receipt is still on the screen.
    await waitFor(() => expect(screen.queryByLabelText('Amount')).toBeNull())
    window.location.hash = '#/new'
    await fill('34')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/^Discard this expense/))
    expect(screen.getByLabelText('Amount')).toHaveValue(34)
  })

  it('goes back to the report when the address names a deleted expense', async () => {
    window.history.replaceState(null, '', `/#/report/${SAMPLE_REPORT.id}/expense/gone`)
    await renderApp()
    expect(await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })).toBeInTheDocument()
    expect(screen.queryByLabelText('Amount')).toBeNull()
  })

  // A skipped slide rejects, and unhandled that raised the notice that a
  // change may not have been saved.
  it('does not report a skipped screen slide as an error', async () => {
    const doc = document as unknown as { startViewTransition?: unknown }
    const caught = vi.fn()
    const ready = { catch: caught }
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    doc.startViewTransition = (update: () => void) => {
      update()
      return { finished: Promise.resolve(), ready }
    }
    try {
      await renderApp()
      fireEvent.click(await screen.findByText(SAMPLE_REPORT.name))
      await screen.findByRole('heading', { level: 1, name: /Sample regional visit/ })
      expect(caught).toHaveBeenCalled()
    } finally {
      delete doc.startViewTransition
      vi.unstubAllGlobals()
    }
  })
})

describe('A new receipt that was not saved', () => {
  const fill = async () => {
    fireEvent.change(await screen.findByLabelText('Amount'), { target: { value: '12.50' } })
    fireEvent.change(screen.getByLabelText('Merchant'), { target: { value: 'Sample Cafe' } })
    const { listDrafts } = await import('./draftStore')
    await waitFor(async () => expect((await listDrafts())[0]?.fields.merchant).toBe('Sample Cafe'))
  }

  it('is offered on the home screen after the app closed, and comes back whole', async () => {
    window.history.replaceState(null, '', '/#/new')
    const db = await renderApp()
    await fill()
    // Closed by the phone: no Back, no question.
    cleanup()
    window.history.replaceState(null, '', '/')
    const { default: App } = await import('./App')
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }))
    await screen.findByText(/hadn't saved/)
    expect(screen.getByLabelText('Amount')).toHaveValue(12.5)
    fireEvent.click(screen.getByRole('button', { name: /^save expense$/i }))
    await screen.findByText(/^Added to/)
    expect((await db.listAllExpenses()).filter((e) => e.merchant === 'Sample Cafe')).toHaveLength(1)
    const { listDrafts } = await import('./draftStore')
    expect(await listDrafts()).toEqual([])
  })

  it('comes back by itself after a reload, and is let go when discarded', async () => {
    window.history.replaceState(null, '', '/#/new')
    await renderApp()
    await fill()
    cleanup()
    const { default: App } = await import('./App')
    render(<App />)
    await screen.findByText(/hadn't saved/)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('button', { name: /scan receipt/i })
    const { listDrafts } = await import('./draftStore')
    await waitFor(async () => expect(await listDrafts()).toEqual([]))
    expect(screen.queryByText('Unsaved receipt')).toBeNull()
  })
})
