// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ExtractedReceipt } from '../ocr'
import type { Expense } from '../types'

// Scope note: this covers the specific gap the audit flagged — the
// three-way branch in save() that decides what (newImages, staleImageIds)
// gets passed to saveExpenseWithImage for an untouched / replaced / removed
// receipt image — not the whole component. OCR is mocked to resolve
// immediately; unmocked it would try to load a real tesseract.js worker.
const db = vi.hoisted(() => ({
  getExpense: vi.fn(),
  // Every report a test names exists; listReports stays empty, so save()
  // reads the one it is given.
  getReport: vi.fn((id: string) => Promise.resolve({ id, name: 'the report', createdAt: 1, startDate: '', endDate: '' })),
  saveExpenseWithImage: vi.fn().mockResolvedValue(undefined),
  inMemory: vi.fn((blob: Blob) => Promise.resolve(blob)),
  isPrivateWindowError: vi.fn(() => false),
  PRIVATE_WINDOW_MESSAGE: 'private window',
  getImage: vi.fn((id: string) => Promise.resolve({ id, blob: new Blob(['x']) })),
  nextPosition: vi.fn().mockResolvedValue(0),
  listReports: vi.fn().mockResolvedValue([]),
  listAllExpenses: vi.fn().mockResolvedValue([]),
  deleteExpense: vi.fn().mockResolvedValue(undefined),
  snapshotExpense: vi.fn().mockResolvedValue({ reports: [], expenses: [], images: [] }),
  restoreSnapshot: vi.fn().mockResolvedValue(undefined),
}))
const { getExpense, saveExpenseWithImage, getImage } = db
vi.mock('../db', () => db)
vi.mock('../ocr', () => ({ isReaderLoaded: vi.fn(() => true), extractReceipt: vi.fn().mockResolvedValue({}), receiptFromText: vi.fn(() => null) }))
vi.mock('../pdfReceipt', () => ({
  readPdfReceipt: vi.fn(() => Promise.resolve({ pages: [new Blob(['page'])], text: '', pagesWithoutText: 1 })),
}))
vi.mock('../image', () => ({
  compressImage: vi.fn(() => Promise.resolve(new Blob(['compressed']))),
  rotateImage: vi.fn((_: Blob, turns: number) => Promise.resolve(new Blob([`turned ${turns}`]))),
}))

const { default: ExpenseEditor } = await import('./ExpenseEditor')

function baseExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 'expense-1',
    reportId: 'report-1',
    position: 0,
    title: 'Lunch',
    merchant: 'Cafe',
    amount: 12.5,
    currency: 'USD',
    date: '2026-07-18',
    category: 'Meals',
    notes: '',
    createdAt: 1,
    ...overrides,
  }
}

function pickFileInput(container: HTMLElement): HTMLInputElement {
  // Both hidden <input type="file"> share no distinguishing attribute except
  // `accept` — the second one (accepting PDFs too) backs "Choose photo or PDF".
  const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]')
  return inputs[1]
}

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:mock-url')
  URL.revokeObjectURL = vi.fn()
  getExpense.mockReset()
  saveExpenseWithImage.mockClear()
  getImage.mockClear()
})

afterEach(() => {
  cleanup()
  // @ts-expect-error -- removing the jsdom-absent methods added above
  delete URL.createObjectURL
  // @ts-expect-error -- same
  delete URL.revokeObjectURL
})

describe('ExpenseEditor save() image argument computation', () => {
  it('attaches a first photo on a brand-new expense: one new image, nothing stale', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={onDone} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Taxi')
    await user.type(screen.getByLabelText('Amount'), '20')
    await user.upload(pickFileInput(container), new File(['photo'], 'receipt.jpg', { type: 'image/jpeg' }))
    await screen.findByAltText('Receipt, page 1')

    await user.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())

    const [expense, newImages, staleImageIds] = saveExpenseWithImage.mock.calls[0]
    expect(newImages).toHaveLength(1)
    expect(staleImageIds).toEqual([])
    expect(expense.imageId).toBe(newImages[0].id)
    expect(expense.extraImageIds).toBeUndefined()
  })

  it('replacing the photo on an existing expense marks every old page stale and writes only the new one', async () => {
    getExpense.mockResolvedValue(baseExpense({ imageId: 'old-1', extraImageIds: ['old-2'] }))
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)
    await screen.findByDisplayValue('Lunch')

    await user.upload(pickFileInput(container), new File(['photo'], 'receipt.jpg', { type: 'image/jpeg' }))
    await waitFor(() => expect(screen.getAllByAltText(/^Receipt/)).toHaveLength(1))

    await user.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())

    const [expense, newImages, staleImageIds] = saveExpenseWithImage.mock.calls[0]
    expect(staleImageIds.sort()).toEqual(['old-1', 'old-2'])
    expect(newImages).toHaveLength(1)
    expect(expense.imageId).toBe(newImages[0].id)
    expect(expense.extraImageIds).toBeUndefined()
  })

  it('removing the photo entirely clears imageId/extraImageIds and stales every old page, with no new images', async () => {
    getExpense.mockResolvedValue(baseExpense({ imageId: 'old-1' }))
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)
    await screen.findByDisplayValue('Lunch')
    await screen.findByAltText('Receipt, page 1')

    await user.click(screen.getByRole('button', { name: /remove/i }))
    await user.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())

    const [expense, newImages, staleImageIds] = saveExpenseWithImage.mock.calls[0]
    expect(newImages).toEqual([])
    expect(staleImageIds).toEqual(['old-1'])
    expect(expense.imageId).toBeUndefined()
    expect(expense.extraImageIds).toBeUndefined()
  })

  it('leaving the photo untouched writes nothing new/stale, keeps the same imageId, and refetches the latest record (cross-tab guard)', async () => {
    getExpense.mockResolvedValue(baseExpense({ imageId: 'old-1' }))
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)
    await screen.findByDisplayValue('Lunch')

    await user.type(screen.getByPlaceholderText('Optional details for the report'), 'edited notes')
    await user.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())

    const [expense, newImages, staleImageIds] = saveExpenseWithImage.mock.calls[0]
    expect(newImages).toEqual([])
    expect(staleImageIds).toEqual([])
    expect(expense.imageId).toBe('old-1')
    // Once for the initial mount fetch, once again in save() to guard
    // against a stale in-tab `existing` that another tab has since changed.
    expect(getExpense).toHaveBeenCalledTimes(2)
  })
})

/**
 * Validation happens when Save is pressed, not by greying Save out.
 *
 * A disabled button explains nothing: it gives a sighted user a control that
 * silently refuses to work and gives a screen-reader user no way at all to
 * find out which field is the problem. So Save stays pressable whatever the
 * draft looks like, and pressing it produces a message that names what is
 * wrong, marks the field it is about, and sends focus there.
 */
describe('ExpenseEditor and a scan that finishes late', () => {
  // A scan takes 10-20 seconds and the fields stay usable while it runs.
  it('does not replace an amount the user typed while the scan was running', async () => {
    const { extractReceipt } = await import('../ocr')
    type Scan = Awaited<ReturnType<typeof extractReceipt>>
    let finishScan: (value: Scan) => void = () => {}
    vi.mocked(extractReceipt).mockReturnValueOnce(
      new Promise<Scan>((resolve) => {
        finishScan = resolve
      }),
    )
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.upload(pickFileInput(container), new File(['photo'], 'receipt.jpg', { type: 'image/jpeg' }))
    await screen.findByAltText('Receipt, page 1')
    await user.type(screen.getByLabelText('Amount'), '42.10')

    finishScan({ merchant: 'Corner Market', total: 999.99, date: '2026-07-01', rawText: '' })

    // The untouched merchant field is filled in; the typed amount stands.
    await waitFor(() => expect(screen.getByPlaceholderText("e.g. Joe's Diner")).toHaveValue('Corner Market'))
    expect(screen.getByLabelText('Amount')).toHaveValue(42.1)
  })

  it('picks a category from the receipt, but not over one already picked', async () => {
    const { extractReceipt } = await import('../ocr')
    const user = userEvent.setup()
    const scan = async () => {
      vi.mocked(extractReceipt).mockResolvedValueOnce({ merchant: 'Harbor Hotel', total: 200, rawText: '' })
      const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
      return () => user.upload(pickFileInput(container), new File(['photo'], 'new.jpg', { type: 'image/jpeg' }))
    }
    await (await scan())()
    await screen.findByText(/Details extracted/)
    expect(screen.getByLabelText('Category')).toHaveValue('Lodging')
    cleanup()

    const upload = await scan()
    await user.selectOptions(screen.getByLabelText('Category'), 'Meals')
    await upload()
    await screen.findByText(/Details extracted/)
    expect(screen.getByLabelText('Category')).toHaveValue('Meals')
  })

  it('says the text reader is missing, not that the receipt is unreadable, and tries again', async () => {
    const { extractReceipt } = await import('../ocr')
    vi.mocked(extractReceipt).mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'ReaderUnavailable' }))
    vi.mocked(extractReceipt).mockResolvedValueOnce({ merchant: 'Corner Market', total: 9.5, rawText: '' })
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.upload(pickFileInput(container), new File(['photo'], 'new.jpg', { type: 'image/jpeg' }))
    await screen.findByText(/hasn't downloaded yet/)
    expect(screen.queryByText(/Couldn't read the receipt/)).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText(/Details extracted/)
    expect(screen.getByLabelText('Amount')).toHaveValue(9.5)
  })

  it('says it is getting ready while the text reader is still downloading', async () => {
    const { extractReceipt, isReaderLoaded } = await import('../ocr')
    vi.mocked(isReaderLoaded).mockReturnValueOnce(false)
    let progress: ((pct: number) => void) | undefined
    vi.mocked(extractReceipt).mockImplementationOnce((_pages, onProgress) => {
      progress = onProgress
      return new Promise(() => {})
    })
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.upload(pickFileInput(container), new File(['photo'], 'new.jpg', { type: 'image/jpeg' }))
    await screen.findByText(/Getting ready to read receipts/)
    act(() => progress!(12))
    expect(screen.getByText('Reading receipt… 12%')).toBeInTheDocument()
  })

  it('does not replace saved values when the photo on an existing expense is replaced', async () => {
    const { extractReceipt } = await import('../ocr')
    vi.mocked(extractReceipt).mockResolvedValueOnce({
      merchant: 'Wrong Guess',
      total: 999.99,
      date: '2020-01-01',
      rawText: '',
    })
    getExpense.mockResolvedValue(baseExpense({ imageId: 'img-1' }))
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)
    await screen.findByAltText('Receipt, page 1')

    await user.upload(pickFileInput(container), new File(['photo'], 'new.jpg', { type: 'image/jpeg' }))
    await screen.findByText(/Details extracted/)

    expect(screen.getByLabelText('Amount')).toHaveValue(12.5)
    expect(screen.getByPlaceholderText("e.g. Joe's Diner")).toHaveValue('Cafe')
  })
})

describe('ExpenseEditor and a receipt from abroad', () => {
  const scan = async (found: Partial<ExtractedReceipt>, props = {}) => {
    const { extractReceipt } = await import('../ocr')
    vi.mocked(extractReceipt).mockResolvedValueOnce({ rawText: '', ...found })
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} {...props} />)
    await user.upload(pickFileInput(container), new File(['photo'], 'receipt.jpg', { type: 'image/jpeg' }))
    await screen.findByText(/Details extracted/)
    return user
  }
  const euro = { total: 42.5, date: '2026-11-03', otherDate: '2026-03-11', isForeign: true as const, currency: 'EUR' }

  it('fills in the currency and asks which way round the date is', async () => {
    const user = await scan(euro)
    expect(screen.getByLabelText('Currency')).toHaveValue('EUR')
    expect(screen.getByLabelText('Date')).toHaveValue('2026-11-03')

    const question = screen.getByRole('group', { name: /could be either way round/ })
    const [first, second] = within(question).getAllByRole('button')
    expect(first).toHaveAttribute('aria-pressed', 'true')
    await user.click(second)
    expect(screen.getByLabelText('Date')).toHaveValue('2026-03-11')
    expect(second).toHaveAttribute('aria-pressed', 'true')
  })

  it('stops asking once another date is entered', async () => {
    await scan(euro)
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-05' } })
    expect(screen.queryByRole('group', { name: /either way round/ })).not.toBeInTheDocument()
  })

  it('does not ask about a receipt with nothing foreign about it', async () => {
    await scan({ total: 9, date: '2026-03-11', otherDate: '2026-11-03' })
    expect(screen.queryByRole('group', { name: /either way round/ })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Currency')).toHaveValue('USD')
  })

  it('says when a foreign receipt does not show its currency', async () => {
    const user = await scan({ total: 125.5, date: '2026-10-14', isForeign: true })
    expect(screen.getByText(/Couldn't tell the currency/)).toBeInTheDocument()
    await user.clear(screen.getByLabelText('Currency'))
    await user.type(screen.getByLabelText('Currency'), 'cop')
    expect(screen.queryByText(/Couldn't tell the currency/)).not.toBeInTheDocument()
  })

  it('leaves the currency of a saved expense alone when its photo is replaced', async () => {
    getExpense.mockResolvedValue(baseExpense({ imageId: 'img-1', currency: 'GBP' }))
    await scan(euro, { expenseId: 'expense-1' })
    expect(screen.getByLabelText('Currency')).toHaveValue('GBP')
  })
})

describe('ExpenseEditor PDF text', () => {
  it("fills the fields from a PDF's own text and does not run OCR", async () => {
    const { extractReceipt, receiptFromText } = await import('../ocr')
    const { readPdfReceipt } = await import('../pdfReceipt')
    vi.mocked(extractReceipt).mockClear()
    vi.mocked(readPdfReceipt).mockResolvedValueOnce({ pages: [new Blob(['page'])], text: 'Acme Car Rental ... Total 162.00', pagesWithoutText: 0 })
    vi.mocked(receiptFromText).mockReturnValueOnce({ merchant: 'Acme Car Rental', total: 162, date: '2026-03-05', rawText: '' })
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.upload(pickFileInput(container), new File(['%PDF'], 'invoice.pdf', { type: 'application/pdf' }))
    await screen.findByText(/Details read from the PDF/)

    expect(receiptFromText).toHaveBeenCalledWith('Acme Car Rental ... Total 162.00')
    expect(extractReceipt).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Amount')).toHaveValue(162)
    expect(screen.getByPlaceholderText("e.g. Joe's Diner")).toHaveValue('Acme Car Rental')
  })

  it('scans a PDF whose text pages are mixed with picture pages, rather than trust the text alone', async () => {
    const { extractReceipt, receiptFromText } = await import('../ocr')
    const { readPdfReceipt } = await import('../pdfReceipt')
    vi.mocked(extractReceipt).mockClear()
    vi.mocked(receiptFromText).mockClear()
    const pages = [new Blob(['text page']), new Blob(['picture page'])]
    vi.mocked(readPdfReceipt).mockResolvedValueOnce({ pages, text: 'Coastal Air\nFare 100.00', pagesWithoutText: 1 })
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.upload(pickFileInput(container), new File(['%PDF'], 'mixed.pdf', { type: 'application/pdf' }))
    await screen.findByText(/Couldn't read the receipt/)
    expect(receiptFromText).not.toHaveBeenCalled()
    expect(extractReceipt).toHaveBeenCalledWith(pages, expect.any(Function))
  })

  it('scans the first page when the PDF has no usable text', async () => {
    const { extractReceipt } = await import('../ocr')
    vi.mocked(extractReceipt).mockClear()
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.upload(pickFileInput(container), new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }))
    await screen.findByText(/Couldn't read the receipt/)
    expect(extractReceipt).toHaveBeenCalledOnce()
  })
})

describe('ExpenseEditor small fixes', () => {
  it('shows a saved amount of 0 instead of an empty field', async () => {
    getExpense.mockResolvedValue(baseExpense({ amount: 0 }))
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)
    await waitFor(() => expect(screen.getByLabelText('Amount')).toHaveValue(0))
  })

  it('keeps reading the attached receipt when a second pick cannot be opened', async () => {
    const { extractReceipt } = await import('../ocr')
    const { compressImage } = await import('../image')
    type Scan = Awaited<ReturnType<typeof extractReceipt>>
    let finishScan: (value: Scan) => void = () => {}
    vi.mocked(extractReceipt).mockReturnValueOnce(
      new Promise<Scan>((resolve) => {
        finishScan = resolve
      }),
    )
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await user.upload(pickFileInput(container), new File(['photo'], 'one.jpg', { type: 'image/jpeg' }))
    await screen.findByText(/Reading receipt/)

    vi.mocked(compressImage).mockRejectedValueOnce(new Error('cannot decode'))
    await user.upload(pickFileInput(container), new File(['bad'], 'two.jpg', { type: 'image/jpeg' }))
    await screen.findByText(/Couldn't process that photo/)

    finishScan({ merchant: 'Corner Market', total: 9.5, rawText: '' })
    await screen.findByText(/Details extracted/)
    expect(screen.queryByText(/Reading receipt/)).toBeNull()
  })
})

describe('ExpenseEditor submit-time validation', () => {
  const SAVE = { name: /^save$/i } as const

  it('leaves Save enabled on a completely empty draft', () => {
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    expect(screen.getByRole('button', SAVE)).toBeEnabled()
  })

  it('rejects a missing amount with an alert, and marks the amount field', async () => {
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Taxi')
    await user.click(screen.getByRole('button', SAVE))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Enter the amount on the receipt before saving.')

    const amount = screen.getByLabelText('Amount')
    expect(amount).toHaveAttribute('aria-invalid', 'true')
    // The message is not merely near the field; it is the field's description,
    // so a screen reader reads it when focus lands there.
    expect(amount).toHaveAttribute('aria-describedby', alert.id)
    expect(amount).toHaveFocus()

    expect(saveExpenseWithImage).not.toHaveBeenCalled()
  })

  it('rejects a draft with neither a title nor a merchant, and marks the title field', async () => {
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByLabelText('Amount'), '20')
    await user.click(screen.getByRole('button', SAVE))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Enter a title or a merchant before saving.')

    const title = screen.getByPlaceholderText('e.g. Team lunch')
    expect(title).toHaveAttribute('aria-invalid', 'true')
    expect(title).toHaveAttribute('aria-describedby', alert.id)
    expect(saveExpenseWithImage).not.toHaveBeenCalled()
  })

  it('saves when a merchant stands in for the title', async () => {
    // The rule is "title or merchant", and the merchant is copied into the
    // title — so a draft with only a merchant has to go through.
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText("e.g. Joe's Diner"), 'Cafe')
    await user.type(screen.getByLabelText('Amount'), '20')
    await user.click(screen.getByRole('button', SAVE))

    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(saveExpenseWithImage.mock.calls[0][0]).toMatchObject({ title: 'Cafe', merchant: 'Cafe' })
  })

  /**
   * The personal amount used to be clamped into [0, amount] on the way to the
   * record: an 80 typed against a $50 receipt was saved as 50, and nothing
   * anywhere said so. One of the two figures is wrong and only the user knows
   * which, so the save is refused and they are told the total it was measured
   * against.
   */
  it('refuses a personal amount above the expense total instead of clamping it', async () => {
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Dinner')
    await user.type(screen.getByLabelText('Amount'), '50')
    await user.type(screen.getByLabelText('Personal amount (you repay)'), '80')
    await user.click(screen.getByRole('button', SAVE))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("The personal amount can't be more than the expense total of 50.00.")

    const personal = screen.getByLabelText('Personal amount (you repay)')
    expect(personal).toHaveAttribute('aria-invalid', 'true')
    expect(personal).toHaveAttribute('aria-describedby', alert.id)
    expect(personal).toHaveFocus()

    // Nothing was written, and in particular nothing was written with the
    // quietly-substituted 50.
    expect(saveExpenseWithImage).not.toHaveBeenCalled()
    // The typed figure is still on screen for the user to correct.
    expect(personal).toHaveValue(80)
  })

  it('refuses a negative personal amount', async () => {
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Dinner')
    await user.type(screen.getByLabelText('Amount'), '50')
    // Set directly rather than typed: a number input holds no value for the
    // lone "-" of a part-typed "-5", so typing it never produces a negative.
    fireEvent.change(screen.getByLabelText('Personal amount (you repay)'), {
      target: { value: '-5' },
    })
    await user.click(screen.getByRole('button', SAVE))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The personal amount has to be a number, and not less than zero.',
    )
    expect(saveExpenseWithImage).not.toHaveBeenCalled()
  })

  it.each(['EU', '€', 'C$'])('refuses %s as a currency, and marks the currency field', async (typed) => {
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Dinner')
    await user.type(screen.getByLabelText('Amount'), '50')
    const currency = screen.getByLabelText('Currency')
    await user.clear(currency)
    await user.type(currency, typed)
    await user.click(screen.getByRole('button', SAVE))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Enter the three-letter currency code, such as USD, EUR or GBP.')
    expect(currency).toHaveAttribute('aria-invalid', 'true')
    expect(currency).toHaveAttribute('aria-describedby', alert.id)
    expect(currency).toHaveFocus()
    expect(saveExpenseWithImage).not.toHaveBeenCalled()
  })

  it('saves a currency code typed in lower case, in capitals', async () => {
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Dinner')
    await user.type(screen.getByLabelText('Amount'), '50')
    const currency = screen.getByLabelText('Currency')
    await user.clear(currency)
    await user.type(currency, 'eur')
    await user.click(screen.getByRole('button', SAVE))

    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    expect(saveExpenseWithImage.mock.calls[0][0]).toMatchObject({ currency: 'EUR' })
  })

  // The field took any three characters until 1.23.1. Refusing such an
  // expense's own currency would lock someone out of fixing a typo in its
  // notes until they had worked out which code they meant months ago.
  it('saves an expense whose currency an earlier version allowed, when the field is left alone', async () => {
    const user = userEvent.setup()
    getExpense.mockResolvedValue(baseExpense({ currency: '€' }))
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)

    const notes = screen.getByPlaceholderText('Optional details for the report')
    await waitFor(() => expect(screen.getByLabelText('Currency')).toHaveValue('€'))
    await user.type(notes, 'Paid in cash')
    await user.click(screen.getByRole('button', SAVE))

    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    expect(saveExpenseWithImage.mock.calls[0][0]).toMatchObject({ currency: '€', notes: 'Paid in cash' })
  })

  // What Chrome's date field stores for a year typed as two digits, or with
  // one too many. Set directly: a test cannot type into the field's segments.
  it.each(['0026-07-18', '20266-07-18'])('refuses the date %s, and marks the date field', async (date) => {
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Dinner')
    await user.type(screen.getByLabelText('Amount'), '50')
    const dateField = screen.getByLabelText('Date')
    fireEvent.change(dateField, { target: { value: date } })
    await user.click(screen.getByRole('button', SAVE))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Check the year in the date: it has to be between 1900 and 2099.')
    expect(dateField).toHaveAttribute('aria-invalid', 'true')
    expect(dateField).toHaveAttribute('aria-describedby', alert.id)
    expect(dateField).toHaveFocus()
    expect(saveExpenseWithImage).not.toHaveBeenCalled()
  })

  it('saves an expense whose date an earlier version allowed, when the field is left alone', async () => {
    const user = userEvent.setup()
    getExpense.mockResolvedValue(baseExpense({ date: '0026-07-18' }))
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)

    await waitFor(() => expect(screen.getByPlaceholderText('e.g. Team lunch')).toHaveValue('Lunch'))
    await user.type(screen.getByPlaceholderText('Optional details for the report'), 'Paid in cash')
    await user.click(screen.getByRole('button', SAVE))

    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    expect(saveExpenseWithImage.mock.calls[0][0]).toMatchObject({ date: '0026-07-18' })
  })

  // Before 1.13.0 a refund was saved as a negative amount, with its personal
  // portion clamped to it. It keeps saving while the amount is left alone.
  it('saves a refund an earlier version stored as a negative amount, when the amount is left alone', async () => {
    const user = userEvent.setup()
    getExpense.mockResolvedValue(baseExpense({ amount: -40, personalAmount: -40 }))
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)

    await waitFor(() => expect(screen.getByLabelText('Amount')).toHaveValue(-40))
    await user.type(screen.getByPlaceholderText('Optional details for the report'), 'Deposit returned')
    await user.click(screen.getByRole('button', SAVE))

    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    expect(saveExpenseWithImage.mock.calls[0][0]).toMatchObject({
      amount: -40,
      personalAmount: -40,
      notes: 'Deposit returned',
    })
  })

  it('refuses a new negative amount on a saved refund', async () => {
    const user = userEvent.setup()
    getExpense.mockResolvedValue(baseExpense({ amount: -40 }))
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)

    const amount = screen.getByLabelText('Amount')
    await waitFor(() => expect(amount).toHaveValue(-40))
    fireEvent.change(amount, { target: { value: '-30' } })
    await user.click(screen.getByRole('button', SAVE))

    expect(await screen.findByRole('alert')).toHaveTextContent("The amount can't be negative")
    expect(saveExpenseWithImage).not.toHaveBeenCalled()
  })

  it("refuses a saved refund's personal amount outside the refund", async () => {
    const user = userEvent.setup()
    getExpense.mockResolvedValue(baseExpense({ amount: -40, personalAmount: -40 }))
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)

    const personal = screen.getByLabelText('Personal amount (you repay)')
    await waitFor(() => expect(personal).toHaveValue(-40))
    fireEvent.change(personal, { target: { value: '5' } })
    await user.click(screen.getByRole('button', SAVE))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'For this refund, the personal amount has to be between -40.00 and 0.00.',
    )
    expect(saveExpenseWithImage).not.toHaveBeenCalled()
  })

  it('refuses an amount finer than the currency goes', async () => {
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Fuel')
    await user.type(screen.getByLabelText('Amount'), '10.005')
    await user.click(screen.getByRole('button', SAVE))
    expect(await screen.findByRole('alert')).toHaveTextContent('USD has 2 decimal places at most')
    expect(saveExpenseWithImage).not.toHaveBeenCalled()

    // Kuwaiti dinars have three.
    await user.clear(screen.getByLabelText('Currency'))
    await user.type(screen.getByLabelText('Currency'), 'KWD')
    await user.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
  })

  it('keeps saving a finer amount from an earlier version while it is left alone', async () => {
    const user = userEvent.setup()
    getExpense.mockResolvedValue(baseExpense({ amount: 10.005 }))
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)

    await waitFor(() => expect(screen.getByLabelText('Amount')).toHaveValue(10.005))
    await user.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    expect(saveExpenseWithImage.mock.calls[0][0]).toMatchObject({ amount: 10.005 })
  })

  it('accepts a personal amount equal to the whole expense', async () => {
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Dinner')
    await user.type(screen.getByLabelText('Amount'), '50')
    await user.type(screen.getByLabelText('Personal amount (you repay)'), '50')
    await user.click(screen.getByRole('button', SAVE))

    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    expect(saveExpenseWithImage.mock.calls[0][0]).toMatchObject({ amount: 50, personalAmount: 50 })
  })

  it('clears the message once the user answers it', async () => {
    // Typing is the user responding, so leaving a complaint on screen about a
    // value they have since changed would be stale rather than helpful.
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Taxi')
    await user.click(screen.getByRole('button', SAVE))
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Amount'), '20')

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText('Amount')).not.toHaveAttribute('aria-invalid')
  })

  it('moves focus back to the field again when Save is pressed a second time with the same problem', async () => {
    // The rejection stores a fresh object every time, so a second press still
    // moves focus rather than looking like nothing happened.
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)

    await user.type(screen.getByPlaceholderText('e.g. Team lunch'), 'Taxi')
    await user.click(screen.getByRole('button', SAVE))
    await screen.findByRole('alert')

    screen.getByPlaceholderText("e.g. Joe's Diner").focus()
    await user.click(screen.getByRole('button', SAVE))

    await waitFor(() => expect(screen.getByLabelText('Amount')).toHaveFocus())
  })
})

const SAVE_BUTTON = { name: /^save$/i }

describe('ExpenseEditor in 1.25.0', () => {
  const report = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Report ${id}`, createdAt: 1, ...extra })

  beforeEach(() => {
    db.listReports.mockResolvedValue([])
    db.listAllExpenses.mockResolvedValue([])
    db.nextPosition.mockClear()
  })

  it('saves the time of day, and leaves it off when blank', async () => {
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await user.type(screen.getByLabelText('Amount'), '20')
    await user.type(screen.getByLabelText('Merchant'), 'Cafe')
    fireEvent.change(screen.getByLabelText('Time (optional)'), { target: { value: '19:05' } })
    await user.click(screen.getByRole('button', SAVE_BUTTON))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    expect(saveExpenseWithImage.mock.calls[0][0].time).toBe('19:05')

    saveExpenseWithImage.mockClear()
    cleanup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await user.type(screen.getByLabelText('Amount'), '20')
    await user.type(screen.getByLabelText('Merchant'), 'Cafe')
    await user.click(screen.getByRole('button', SAVE_BUTTON))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    expect(saveExpenseWithImage.mock.calls[0][0]).not.toHaveProperty('time')
  })

  it('fills the time, like the date, from the scanned receipt', async () => {
    const ocr = await import('../ocr')
    vi.mocked(ocr.extractReceipt).mockResolvedValueOnce({ merchant: 'Cafe', date: '2026-07-18', time: '07:45', total: 4.5, rawText: '' })
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await user.upload(pickFileInput(container), new File(['photo'], 'receipt.jpg', { type: 'image/jpeg' }))
    await waitFor(() => expect(screen.getByLabelText('Time (optional)')).toHaveValue('07:45'))
  })

  it('files a receipt scanned from the home screen into the trip its date falls in', async () => {
    db.listReports.mockResolvedValue([
      report('memphis', { startDate: '2026-07-16', endDate: '2026-07-19' }),
      report('toronto', { startDate: '2026-06-01', endDate: '2026-06-04' }),
    ])
    const ocr = await import('../ocr')
    vi.mocked(ocr.extractReceipt).mockResolvedValueOnce({ merchant: 'Cafe', date: '2026-07-18', total: 4.5, rawText: '' })
    db.getReport.mockResolvedValueOnce(report('memphis') as never)
    const onDone = vi.fn()
    const file = new File(['photo'], 'receipt.jpg', { type: 'image/jpeg' })
    render(<ExpenseEditor initialFile={file} onDone={onDone} />)
    await waitFor(() => expect(screen.getByLabelText('Report')).toHaveValue('memphis'))
    await userEvent.setup().click(screen.getByRole('button', SAVE_BUTTON))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ id: 'memphis', name: 'Report memphis' }))
    expect(saveExpenseWithImage.mock.calls[0][0].reportId).toBe('memphis')
    expect(saveExpenseWithImage.mock.calls[0][3]).toBeUndefined()
  })

  it('makes a new report for a receipt no report covers', async () => {
    const onDone = vi.fn()
    const user = userEvent.setup()
    render(<ExpenseEditor onDone={onDone} />)
    await waitFor(() => expect(screen.getByLabelText('Report')).toHaveValue('__new__'))
    await user.type(screen.getByLabelText('Amount'), '20')
    await user.type(screen.getByLabelText('Merchant'), 'Cafe')
    await user.click(screen.getByRole('button', SAVE_BUTTON))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    // Handed over with the expense, to be written together with it.
    const made = saveExpenseWithImage.mock.calls[0][3]
    expect(made).toMatchObject({ startDate: '', endDate: '' })
    expect(made.name).toMatch(/^Expenses, /)
    expect(saveExpenseWithImage.mock.calls[0][0].reportId).toBe(made.id)
  })

  // Saving put the expense back without the photo still shown on the screen.
  it('puts the receipt back too when the expense was deleted in another tab', async () => {
    getExpense.mockResolvedValueOnce(baseExpense({ imageId: 'img-1' }))
    const blob = new Blob(['photo'])
    getImage.mockResolvedValueOnce({ id: 'img-1', blob })
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)
    await screen.findByAltText('Receipt, page 1')
    getExpense.mockResolvedValueOnce(undefined)
    await user.click(screen.getByRole('button', SAVE_BUTTON))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    const [expense, newImages] = saveExpenseWithImage.mock.calls[0]
    expect(newImages).toEqual([{ id: expense.imageId, blob }])
  })

  it('moves a saved expense to the report picked for it', async () => {
    getExpense.mockResolvedValue(baseExpense({ position: 3 }))
    db.listReports.mockResolvedValue([report('report-1'), report('report-2')])
    db.getReport.mockResolvedValueOnce(report('report-2') as never)
    const onDone = vi.fn()
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={onDone} />)
    await screen.findByDisplayValue('Lunch')
    await user.selectOptions(await screen.findByLabelText('Report'), 'report-2')
    await user.click(screen.getByRole('button', SAVE_BUTTON))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    expect(saveExpenseWithImage.mock.calls[0][0].reportId).toBe('report-2')
    expect(db.nextPosition).toHaveBeenCalledWith('report-2')
    expect(onDone).toHaveBeenCalledWith({ id: 'report-2', name: 'Report report-2' })
  })

  it('remembers the category last used at a merchant, and the currency the report is in', async () => {
    db.listAllExpenses.mockResolvedValue([
      baseExpense({ id: 'old', merchant: 'Air Canada', category: 'Travel', currency: 'CAD', createdAt: 5 }),
    ])
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await waitFor(() => expect(screen.getByLabelText('Currency')).toHaveValue('CAD'))
    await user.type(screen.getByLabelText('Merchant'), 'air canada')
    expect(screen.getByLabelText('Category')).toHaveValue('Travel')
  })

  it('asks about a currency taken from the report, and keeps a "$" receipt out of its pounds', async () => {
    const { extractReceipt } = await import('../ocr')
    db.listAllExpenses.mockResolvedValue([baseExpense({ id: 'old', currency: 'GBP', createdAt: 5 })])
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await waitFor(() => expect(screen.getByLabelText('Currency')).toHaveValue('GBP'))

    vi.mocked(extractReceipt).mockResolvedValueOnce({ rawText: '', total: 12.86 })
    await user.upload(pickFileInput(container), new File(['photo'], 'one.jpg', { type: 'image/jpeg' }))
    await screen.findByText(/Details extracted/)
    expect(screen.getByLabelText('Currency')).toHaveValue('GBP')
    expect(screen.getByText(/Couldn't tell the currency/)).toBeInTheDocument()

    vi.mocked(extractReceipt).mockResolvedValueOnce({ rawText: '', total: 15.55, dollarSign: true })
    await user.upload(pickFileInput(container), new File(['photo'], 'two.jpg', { type: 'image/jpeg' }))
    await waitFor(() => expect(screen.getByLabelText('Amount')).toHaveValue(15.55))
    expect(screen.getByLabelText('Currency')).toHaveValue('USD')
    expect(screen.queryByText(/Couldn't tell the currency/)).toBeNull()
  })

  it('deletes from the editor without asking, and offers Undo', async () => {
    getExpense.mockResolvedValue(baseExpense())
    const onDeleted = vi.fn()
    const confirm = vi.spyOn(window, 'confirm')
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} onDeleted={onDeleted} />)
    await screen.findByDisplayValue('Lunch')
    await user.click(screen.getByRole('button', { name: /delete expense/i }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(confirm).not.toHaveBeenCalled()
    expect(db.deleteExpense).toHaveBeenCalledWith('expense-1')
    const [reportId, message, undo] = onDeleted.mock.calls[0]
    expect(reportId).toBe('report-1')
    expect(message).toBe('Deleted "Lunch"')
    await undo()
    expect(db.restoreSnapshot).toHaveBeenCalled()
    confirm.mockRestore()
  })

  it('opens the camera on the tap for "Save and scan next", then hands over the saved report', async () => {
    const onScanNext = vi.fn()
    const onSavedScanNext = vi.fn()
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} onScanNext={onScanNext} onSavedScanNext={onSavedScanNext} />)
    await user.type(screen.getByLabelText('Amount'), '20')
    await user.type(screen.getByLabelText('Merchant'), 'Cafe')
    await user.click(screen.getByRole('button', { name: /save and scan next/i }))
    expect(onScanNext).toHaveBeenCalled()
    await waitFor(() => expect(onSavedScanNext).toHaveBeenCalledWith({ id: 'report-1', name: 'the report' }))
  })

  it('does not open the camera when the fields need fixing first', async () => {
    const onScanNext = vi.fn()
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} onScanNext={onScanNext} onSavedScanNext={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: /save and scan next/i }))
    expect(onScanNext).not.toHaveBeenCalled()
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the amount')
  })

  it('offers the currencies used recently as one-tap choices', async () => {
    db.listAllExpenses.mockResolvedValue([
      baseExpense({ id: 'a', currency: 'USD', createdAt: 3 }),
      baseExpense({ id: 'b', reportId: 'other', currency: 'eur', createdAt: 9 }),
      baseExpense({ id: 'c', reportId: 'other', currency: 'C$', createdAt: 8 }),
      baseExpense({ id: 'd', reportId: 'other', currency: 'GBP', createdAt: 7 }),
    ])
    const user = userEvent.setup()
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    const group = await screen.findByRole('group', { name: 'Recent currencies' })
    // Newest first, typed codes upper-cased, and a code no rate can be set for left out.
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['EUR', 'GBP', 'USD'])
    expect(within(group).getByRole('button', { name: 'USD' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(group).getByRole('button', { name: 'GBP' }))
    expect(screen.getByLabelText('Currency')).toHaveValue('GBP')
    expect(within(group).getByRole('button', { name: 'GBP' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows no currency choices while only one currency is in use', async () => {
    db.listAllExpenses.mockResolvedValue([baseExpense({ id: 'a', currency: 'USD', createdAt: 3 })])
    render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await screen.findByLabelText('Currency')
    await waitFor(() => expect(db.listAllExpenses).toHaveBeenCalled())
    expect(screen.queryByRole('group', { name: 'Recent currencies' })).toBeNull()
  })
})

describe('what the card was charged', () => {
  const label = 'Card charge in USD (optional)'
  const open = async (overrides: Partial<Expense>) => {
    getExpense.mockResolvedValue(baseExpense(overrides))
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)
    await screen.findByDisplayValue('Lunch')
  }
  const save = () => fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
  const saved = async () => {
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    return saveExpenseWithImage.mock.calls[0][0] as Expense
  }
  const type = (value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

  it('is asked for only on an expense in another currency', async () => {
    await open({})
    expect(screen.queryByLabelText(label)).toBeNull()
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'EUR' } })
    expect(screen.getByLabelText(label)).toBeInTheDocument()
  })

  it('is saved as typed, and comes back when the expense is opened', async () => {
    await open({ currency: 'EUR' })
    type('13.98')
    save()
    expect(await saved()).toMatchObject({ amount: 12.5, currency: 'EUR', chargedUsd: 13.98 })
    cleanup()
    await open({ currency: 'EUR', chargedUsd: 13.98 })
    expect(screen.getByLabelText(label)).toHaveValue(13.98)
  })

  it('is not stored when left blank, cleared, or once the expense is in dollars', async () => {
    await open({ currency: 'EUR' })
    save()
    expect(await saved()).not.toHaveProperty('chargedUsd')
    cleanup()
    saveExpenseWithImage.mockClear()
    await open({ currency: 'EUR', chargedUsd: 13.98 })
    type('')
    save()
    expect(await saved()).not.toHaveProperty('chargedUsd')
    cleanup()
    saveExpenseWithImage.mockClear()
    await open({ currency: 'EUR', chargedUsd: 13.98 })
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'USD' } })
    save()
    expect(await saved()).not.toHaveProperty('chargedUsd')
  })

  it('refuses text the number field cannot read, which reads as blank', async () => {
    await open({ currency: 'EUR' })
    Object.defineProperty(screen.getByLabelText(label), 'validity', { value: { badInput: true } })
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent(/plain number/)
    expect(saveExpenseWithImage).not.toHaveBeenCalled()
  })

  it.each([
    ['0', /more than zero/],
    ['-4', /more than zero/],
    ['13.985', /2 decimal places/],
  ])('refuses %s, and says why at the field', async (value, message) => {
    await open({ currency: 'EUR' })
    type(value)
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByLabelText(label)).toHaveFocus()
    expect(saveExpenseWithImage).not.toHaveBeenCalled()
  })
})

describe('A receipt swapped for another', () => {
  const scanOf = async (...results: object[]) => {
    const { extractReceipt } = await import('../ocr')
    for (const r of results) vi.mocked(extractReceipt).mockResolvedValueOnce({ rawText: '', ...r })
  }
  const photo = (name: string) => new File(['photo'], name, { type: 'image/jpeg' })
  const first = { merchant: 'Harbor Grill', total: 35.75, date: '2026-07-18', time: '18:42' }

  // The first receipt's amount and date used to stay beside the second photo
  // whenever the second could not be read in full, under "Details extracted".
  it("does not leave the first receipt's details beside the second photo", async () => {
    await scanOf(first, { merchant: 'City Taxi' })
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await user.upload(pickFileInput(container), photo('one.jpg'))
    await screen.findByText(/Details extracted/)
    expect(screen.getByLabelText('Amount')).toHaveValue(35.75)

    await user.upload(pickFileInput(container), photo('two.jpg'))
    await screen.findByText(/No amount found/)
    expect(screen.getByLabelText('Amount')).toHaveValue(null)
    expect(screen.getByLabelText('Date')).not.toHaveValue('2026-07-18')
    expect(screen.getByLabelText(/^Time/)).toHaveValue('')
    expect(screen.getByLabelText('Merchant')).toHaveValue('City Taxi')
    expect(screen.getByLabelText('Title')).toHaveValue('City Taxi')
  })

  it('keeps what was typed, and clears the rest, when the receipt is removed', async () => {
    await scanOf({ ...first, currency: 'EUR' })
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await user.upload(pickFileInput(container), photo('one.jpg'))
    await screen.findByText(/Details extracted/)
    expect(screen.getByLabelText('Currency')).toHaveValue('EUR')
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '30' } })
    await user.click(screen.getByRole('button', { name: /remove/i }))
    expect(screen.getByLabelText('Currency')).toHaveValue('USD')
    expect(screen.getByLabelText('Amount')).toHaveValue(30)
    expect(screen.getByLabelText('Merchant')).toHaveValue('')
    expect(screen.getByLabelText('Title')).toHaveValue('')
  })

  // The app can't tell which way up a photo with no record of it was held.
  it('turns a sideways photo, reads it again and saves it that way', async () => {
    const { rotateImage } = await import('../image')
    const { extractReceipt } = await import('../ocr')
    await scanOf({}, first)
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await user.upload(pickFileInput(container), photo('sideways.jpg'))
    await screen.findByText(/If the photo is sideways, tap Rotate/)
    await user.click(screen.getByRole('button', { name: 'Rotate' }))
    await screen.findByText(/Details extracted/)
    expect(screen.getByLabelText('Amount')).toHaveValue(35.75)
    const original = vi.mocked(rotateImage).mock.calls[0][0]
    expect(vi.mocked(extractReceipt).mock.lastCall![0]).toEqual([await vi.mocked(rotateImage).mock.results[0].value])

    // The second turn starts from the photo as taken, not from the first turn.
    await scanOf({})
    await user.click(screen.getByRole('button', { name: 'Rotate' }))
    await screen.findByText(/Couldn't read the receipt/)
    expect(rotateImage).toHaveBeenLastCalledWith(original, 2)
    // What the first turn read goes with it.
    expect(screen.getByLabelText('Amount')).toHaveValue(null)

    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '12' } })
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Lunch' } })
    await user.click(screen.getByRole('button', SAVE_BUTTON))
    await waitFor(() => expect(saveExpenseWithImage).toHaveBeenCalled())
    const pages = JSON.stringify(await Promise.all(saveExpenseWithImage.mock.lastCall!.flat(3).map(async (a: unknown) =>
      a && typeof a === 'object' && 'blob' in a ? (a.blob as Blob).text() : null)))
    expect(pages).toContain('turned 2')
  })

  it('fills in the amount Add many could not read, once the photo is turned', async () => {
    getExpense.mockResolvedValue(baseExpense({ imageId: 'img-1', amount: 0, date: '', merchant: '' }))
    db.getImage.mockResolvedValueOnce({ id: 'img-1', blob: new Blob(['sideways']) })
    await scanOf(first)
    render(<ExpenseEditor reportId="report-1" expenseId="expense-1" onDone={vi.fn()} />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Rotate' }))
    await screen.findByText(/Details extracted/)
    expect(screen.getByLabelText('Amount')).toHaveValue(35.75)
    expect(screen.getByLabelText('Date')).toHaveValue('2026-07-18')
  })

  it('offers no Rotate for a PDF of several pages', async () => {
    const { readPdfReceipt } = await import('../pdfReceipt')
    vi.mocked(readPdfReceipt).mockResolvedValueOnce({ pages: [new Blob(['1']), new Blob(['2'])], text: '', pagesWithoutText: 2 })
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await user.upload(pickFileInput(container), new File(['%PDF'], 'two.pdf', { type: 'application/pdf' }))
    await screen.findByText(/Couldn't read the receipt/)
    expect(screen.queryByRole('button', { name: 'Rotate' })).toBeNull()
  })

  it('says so when a photo gave nothing', async () => {
    await scanOf({})
    const user = userEvent.setup()
    const { container } = render(<ExpenseEditor reportId="report-1" onDone={vi.fn()} />)
    await user.upload(pickFileInput(container), photo('blurred.jpg'))
    expect(await screen.findByText(/Couldn't read the receipt/)).toBeInTheDocument()
    expect(screen.queryByText(/Details extracted/)).toBeNull()
  })
})

describe('Leaving while a file is still being processed', () => {
  // It is not in the draft yet, so Back used to drop it without asking.
  it('asks first, for a receipt picked before the editor opened', async () => {
    const { compressImage } = await import('../image')
    const { hasUnsavedWork } = await import('../unsavedWork')
    vi.mocked(compressImage).mockReturnValueOnce(new Promise(() => {}))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const onDone = vi.fn()
    render(<ExpenseEditor initialFile={new File(['photo'], 'one.jpg', { type: 'image/jpeg' })} onDone={onDone} />)
    await screen.findByText(/Processing file/)
    expect(hasUnsavedWork()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/^Discard this expense/))
    expect(onDone).not.toHaveBeenCalled()
    confirm.mockRestore()
  })
})
