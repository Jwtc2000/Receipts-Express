// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetFakeIndexedDB } from './test/idb-reset'
import type { Expense, Report } from './types'
import type { ExtractedReceipt } from './ocr'
import { currencyUsedIn } from './capture'

// Each fake file's content says what the scan of it finds, as JSON, and its
// stored picture is those same bytes. "broken" can't be opened, "unreadable"
// opens but defeats the reader.
const reader = vi.hoisted(() => ({ load: vi.fn(() => Promise.resolve()), reads: [] as string[] }))
vi.mock('./image', () => ({
  compressImage: vi.fn(async (file: File) => {
    const text = await file.text()
    if (text === 'broken') throw new Error('Could not load image')
    // Node's own Blob: the fake database can't copy a jsdom one.
    const { Blob: NodeBlob } = await import('node:buffer')
    return new NodeBlob([text]) as unknown as Blob
  }),
}))
vi.mock('./ocr', () => ({
  loadReader: reader.load,
  receiptFromText: () => null,
  extractReceipt: vi.fn(async (pages: Blob[]) => {
    const text = await pages[0].text()
    reader.reads.push(text)
    if (text === 'unreadable') throw new Error('no')
    return { rawText: '', ...JSON.parse(text) } as ExtractedReceipt
  }),
}))

// Loaded afresh for each test, on an empty database (see resetFakeIndexedDB).
let db: typeof import('./db')
let newBatch: (typeof import('./batch'))['newBatch']
let runBatch: (typeof import('./batch'))['runBatch']
let dateDoubt: (typeof import('./batch'))['dateDoubt']
let duplicateOf: (typeof import('./batch'))['duplicateOf']
let itemDoubts: (typeof import('./batch'))['itemDoubts']

type Found = Partial<ExtractedReceipt>
const photo = (content: Found | string, name = 'IMG.jpg') =>
  new File([typeof content === 'string' ? content : JSON.stringify(content)], name, { type: 'image/jpeg' })

async function add(files: File[], reportId?: string, signal = new AbortController().signal) {
  const held = new Map(files.map((f, i) => [i, f]))
  const state = await runBatch(newBatch(files, reportId), held, () => {}, signal)
  return { state, held, reports: await db.listReports(), expenses: await db.listAllExpenses() }
}

const statuses = (state: { items: { status: string }[] }) => state.items.map((it) => it.status)

function expense(id: string, overrides: Partial<Expense> = {}): Expense {
  return {
    id,
    reportId: 'r',
    position: 0,
    title: 'Cafe',
    merchant: 'Cafe',
    amount: 5,
    currency: 'USD',
    date: '2026-12-15',
    category: 'Meals',
    notes: '',
    createdAt: 1,
    ...overrides,
  }
}

const trip = (overrides: Partial<Report> = {}): Report => ({ id: 'r', name: 'Trip', createdAt: 1, ...overrides })

beforeEach(async () => {
  resetFakeIndexedDB()
  db = await import('./db')
  ;({ newBatch, runBatch, dateDoubt, duplicateOf, itemDoubts } = await import('./batch'))
  reader.load.mockReset().mockResolvedValue(undefined)
  reader.reads.length = 0
})

describe('runBatch', () => {
  it('guesses what a receipt from a new merchant is for, and otherwise uses the last choice there', async () => {
    await db.saveExpense(expense('old', { merchant: 'Corner Grill', category: 'Entertainment' }))
    const { expenses } = await add([
      photo({ merchant: 'Harbor Hotel', total: 200, rawText: '' }, 'a.jpg'),
      photo({ merchant: 'Corner Grill', total: 20, rawText: '' }, 'b.jpg'),
      photo({ merchant: 'Acme', total: 5, rawText: 'Thank you' }, 'c.jpg'),
    ])
    const of = (merchant: string) => expenses.find((e) => e.merchant === merchant && e.id !== 'old')?.category
    expect([of('Harbor Hotel'), of('Corner Grill'), of('Acme')]).toEqual(['Lodging', 'Entertainment', 'Other'])
  })

  it('puts a week of photos, picked in any order with nothing started, into one report by day', async () => {
    const days = ['14', '20', '17', '15', '19', '16', '18']
    const { state, held, reports, expenses } = await add(
      days.map((d) => photo({ merchant: `Shop ${d}`, date: `2026-12-${d}`, total: Number(d), time: '12:30' })),
    )
    expect(statuses(state)).toEqual(days.map(() => 'added'))
    expect(state.running).toBe(false)
    expect(held.size).toBe(0)
    expect(reports.map((r) => r.name)).toEqual(['Expenses, December 2026'])
    expect(expenses).toHaveLength(7)
    const listed = await db.listExpenses(reports[0].id)
    expect(listed.map((e) => e.date)).toEqual(['14', '15', '16', '17', '18', '19', '20'].map((d) => `2026-12-${d}`))
    expect(listed[0]).toMatchObject({ title: 'Shop 14', amount: 14, currency: 'USD', time: '12:30', category: 'Other' })
    expect(await db.getImage(listed[0].imageId!)).toBeDefined()
  })

  it('names the report for the month most receipts are from', async () => {
    const { reports } = await add(
      ['2026-11-30', '2026-12-01', '2026-12-02'].map((date) => photo({ merchant: date, date, total: 1 })),
    )
    expect(reports.map((r) => r.name)).toEqual(['Expenses, December 2026'])
  })

  // The far receipt is read first and starts a report; the later ones turn out
  // to join it to a trip already there, and the new report is not left empty.
  it('moves receipts and drops the new report when later ones show they belong to a trip', async () => {
    await db.saveReport(trip())
    await db.saveExpenses([expense('old', { date: '2026-12-10', currency: 'EUR' })])
    const { reports, expenses } = await add(
      ['2026-12-14', '2026-12-12'].map((date) => photo({ merchant: date, date, total: 1 })),
    )
    expect(reports.map((r) => r.id)).toEqual(['r'])
    expect(expenses.map((e) => e.reportId)).toEqual(['r', 'r', 'r'])
  })

  it('keeps every receipt in the report it was opened from', async () => {
    await db.saveReport(trip({ startDate: '2026-12-14', endDate: '2026-12-17' }))
    await db.saveExpenses([expense('old', { currency: 'EUR', merchant: 'Hotel', category: 'Lodging' })])
    const { reports, expenses } = await add(
      [photo({ merchant: 'hotel', date: '2026-08-01', total: 9 }), photo({ merchant: 'B', total: 2 })],
      'r',
    )
    expect(reports).toHaveLength(1)
    expect(expenses.every((e) => e.reportId === 'r')).toBe(true)
    // In the report's currency, and the category last used there.
    expect(expenses.find((e) => e.amount === 9)).toMatchObject({ currency: 'EUR', category: 'Lodging' })
  })

  it('carries on past a file that will not open, and says which', async () => {
    const { state, expenses } = await add([
      photo({ merchant: 'A', date: '2026-12-14', total: 1 }),
      photo('broken', 'IMG_2.heic'),
      photo({ merchant: 'C', date: '2026-12-15', total: 3 }),
    ])
    expect(statuses(state)).toEqual(['added', 'failed', 'added'])
    expect(state.items[1]).toMatchObject({ fileName: 'IMG_2.heic', message: expect.stringMatching(/couldn't process/i) })
    expect(expenses).toHaveLength(2)
  })

  it('keeps the picture of a receipt it cannot read, with the details blank', async () => {
    const { expenses, state } = await add([photo('unreadable'), photo({ merchant: 'A', date: '2026-12-14', total: 1 })])
    const blank = expenses.find((e) => !e.merchant)!
    expect(blank).toMatchObject({ title: 'Receipt', amount: 0, date: '' })
    expect(blank.imageId).toBeTruthy()
    expect(itemDoubts(state.items[0], blank, undefined, expenses)).toEqual(['No date', 'No amount', 'No merchant'])
  })

  it('adds the same picture once, in one go or on another day', async () => {
    const a = { merchant: 'A', date: '2026-12-14', total: 1 }
    const first = await add([photo(a), photo(a)])
    expect(statuses(first.state)).toEqual(['added', 'already'])
    const again = await add([photo(a), photo({ merchant: 'B', date: '2026-12-15', total: 2 })])
    expect(statuses(again.state)).toEqual(['already', 'added'])
    expect(again.expenses).toHaveLength(2)
    expect(again.reports).toHaveLength(1)
    // Skipped before the slow part.
    expect(reader.reads).toHaveLength(2)
  })

  it('adds nothing when the reader will not load, and everything on trying again', async () => {
    reader.load.mockRejectedValueOnce(new Error('offline'))
    const files = [photo({ merchant: 'A', date: '2026-12-14', total: 1 })]
    const { state, held, expenses } = await add(files)
    expect(expenses).toHaveLength(0)
    expect(state).toMatchObject({ running: false, problem: expect.stringMatching(/connect once/) })
    const retried = await runBatch(state, held, () => {}, new AbortController().signal)
    expect(statuses(retried)).toEqual(['added'])
    expect(retried.problem).toBeUndefined()
  })

  it('stops when told to, keeps what was read, and can go on with the rest', async () => {
    const files = [1, 2, 3].map((n) => photo({ merchant: `M${n}`, date: `2026-12-1${n}`, total: n }))
    const held = new Map(files.map((f, i) => [i, f]))
    const controller = new AbortController()
    const stopped = await runBatch(
      newBatch(files),
      held,
      (s) => s.items[1].status === 'reading' && controller.abort(),
      controller.signal,
    )
    expect(statuses(stopped)).toEqual(['added', 'waiting', 'waiting'])
    expect(await db.listAllExpenses()).toHaveLength(1)
    const rest = await runBatch(stopped, held, () => {}, new AbortController().signal)
    expect(statuses(rest)).toEqual(['added', 'added', 'added'])
    expect(await db.listReports()).toHaveLength(1)
  })

  it('leaves an opened expense, and a renamed report, as the person left them', async () => {
    const files = [1, 2].map((n) => photo({ merchant: `M${n}`, date: `2026-12-1${n}`, total: n }))
    const held = new Map(files.map((f, i) => [i, f]))
    const controller = new AbortController()
    const stopped = await runBatch(
      newBatch(files),
      held,
      (s) => s.items[1].status === 'reading' && controller.abort(),
      controller.signal,
    )
    const [made] = await db.listReports()
    await db.saveReport({ ...made, name: 'Memphis' })
    const seen = { ...stopped, items: stopped.items.map((it) => (it.expenseId ? { ...it, seen: true } : it)) }
    await runBatch(seen, held, () => {}, new AbortController().signal)
    const reports = await db.listReports()
    expect(reports.map((r) => r.name)).toEqual(['Memphis'])
    expect((await db.listExpenses(made.id)).length).toBe(2)
  })
})

describe('the currency of a batch', () => {
  it('does not put a receipt with a "$" on it in the pounds of the one before', async () => {
    const { expenses } = await add([
      photo({ merchant: 'Tea', total: 9, date: '2026-12-01', currency: 'GBP' }, 'a.jpg'),
      photo({ merchant: 'Bagels', total: 8, date: '2026-12-02', dollarSign: true }, 'b.jpg'),
    ])
    expect(Object.fromEntries(expenses.map((e) => [e.merchant, e.currency]))).toEqual({ Tea: 'GBP', Bagels: 'USD' })
    // Pesos also have the "$", so on a trip to Mexico it stays theirs.
    const trip = [expense('a', { currency: 'mxn', createdAt: 1 }), expense('b', { currency: 'EUR', createdAt: 2 })]
    expect(currencyUsedIn(trip, 'r', true)).toBe('MXN')
    expect(currencyUsedIn(trip, 'r')).toBe('EUR')
    expect(currencyUsedIn([], 'r', true)).toBe('USD')
  })

  it("takes each receipt's own, and the report's last one when it doesn't say", async () => {
    const { expenses } = await add([
      photo({ merchant: 'Café', total: 9, date: '2026-12-01', currency: 'EUR' }, 'a.jpg'),
      photo({ merchant: 'Kiosk', total: 3, date: '2026-12-01' }, 'b.jpg'),
      photo({ merchant: 'Cabs', total: 14, date: '2026-12-02', currency: 'GBP' }, 'c.jpg'),
    ])
    expect(Object.fromEntries(expenses.map((e) => [e.merchant, e.currency]))).toEqual({
      Café: 'EUR',
      Kiosk: 'EUR',
      Cabs: 'GBP',
    })
  })
})

describe('what to check', () => {
  const all = (...e: Expense[]) => e

  it('points out a second copy of the same purchase, on the later one only', () => {
    const a = expense('a')
    const b = expense('b', { createdAt: 2, merchant: 'CAFE', time: '08:10' })
    expect(duplicateOf(b, all(a, b))).toBe(a)
    expect(duplicateOf(a, all(a, b))).toBeUndefined()
  })

  it('takes two coffees at different times for two coffees', () => {
    const a = expense('a', { time: '08:10' })
    expect(duplicateOf(expense('b', { createdAt: 2, time: '15:40' }), [a])).toBeUndefined()
    expect(duplicateOf(expense('c', { createdAt: 2, amount: 0 }), [expense('d', { amount: 0 })])).toBeUndefined()
  })

  it('points out a date outside the trip, or far from every other receipt', () => {
    const report = trip({ startDate: '2026-12-14', endDate: '2026-12-17' })
    expect(dateDoubt(expense('a', { date: '2026-12-18' }), report, [])).toBeNull()
    expect(dateDoubt(expense('a', { date: '2026-12-10' }), report, [])).toBe('Outside the trip dates')
    const week = ['2026-12-14', '2026-12-15', '2026-12-16'].map((date, i) => expense(`w${i}`, { date }))
    expect(dateDoubt(expense('a', { date: '2026-02-15' }), trip(), week)).toBe('Date is far from the others')
    expect(dateDoubt(week[0], trip(), week)).toBeNull()
    expect(dateDoubt(expense('a', { date: '2099-01-01' }), trip(), week)).toBe('Date is in the future')
  })

  // When 03/11/2026 is taken as March 11, a European trip in the first
  // twelve days of a month lands on one day of many months.
  it('says when a date fits once its day and month are swapped', () => {
    const swap = 'Day and month may be swapped'
    const misread = ['2026-03-11', '2026-04-11', '2026-05-11'].map((date, i) => expense(`m${i}`, { date }))
    expect(misread.map((e) => dateDoubt(e, trip(), misread))).toEqual([swap, swap, swap])
    const mixed = [expense('a', { date: '2026-11-13' }), expense('b', { date: '2026-11-14' })]
    expect(dateDoubt(expense('c', { date: '2026-12-11' }), trip(), mixed)).toBe(swap)
    const report = trip({ startDate: '2026-11-02', endDate: '2026-11-06' })
    expect(dateDoubt(expense('d', { date: '2026-03-11' }), report, [])).toBe(swap)
  })

  it('names the other date of a foreign receipt, until the date is changed', () => {
    const e = expense('a', { date: '2025-11-03', currency: 'EUR' })
    const item = {
      key: 0, fileName: '', status: 'added' as const, expenseId: 'a',
      readDate: '2025-11-03', otherDate: '2025-03-11', isForeign: true,
    }
    expect(itemDoubts(item, e, undefined, [e])).toEqual(['Or Mar 11, 2025?'])
    expect(itemDoubts({ ...item, noCurrency: true }, e, undefined, [e])[0]).toBe('Check the currency')
    expect(itemDoubts(item, { ...e, date: '2025-03-11' }, undefined, [e])).toEqual([])
    expect(itemDoubts({ ...item, isForeign: undefined }, { ...e, currency: 'USD' }, undefined, [e])).toEqual([])
  })

  it('asks about a currency that came from the other receipts, unless it is dollars', () => {
    const e = expense('a', { currency: 'GBP' })
    const item = { key: 0, fileName: '', status: 'added' as const, expenseId: 'a', noCurrency: true }
    expect(itemDoubts(item, e, undefined, [e])).toEqual(['Check the currency'])
    expect(itemDoubts({ ...item, noCurrency: false }, e, undefined, [e])).toEqual([])
    expect(itemDoubts(item, { ...e, currency: 'USD' }, undefined, [e])).toEqual([])
  })

  it('drops the questions once the expense was opened, but not what is missing', () => {
    const e = expense('a', { date: '' })
    const item = { key: 0, fileName: '', status: 'added' as const, expenseId: 'a', totalIsGuess: true }
    expect(itemDoubts(item, e, undefined, [e])).toEqual(['No date', 'Check the amount'])
    expect(itemDoubts({ ...item, seen: true }, e, undefined, [e])).toEqual(['No date'])
  })
})
