import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBObjectStore } from 'fake-indexeddb'
import { resetFakeIndexedDB } from './test/idb-reset'
import type { Expense } from './types'

beforeEach(() => {
  resetFakeIndexedDB()
})

function makeExpense(overrides: Partial<Expense> = {}): Expense {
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
    createdAt: Date.now(),
    ...overrides,
  }
}

describe('saveExpenseWithImage', () => {
  beforeEach(async () => {
    const db = await import('./db')
    await db.saveReport({ id: 'report-1', name: 'Trip', createdAt: 1 })
  })

  // Saved into a report another tab had deleted, an expense looked saved and
  // was never shown again.
  it('refuses an expense whose report is gone, and writes none of it', async () => {
    const db = await import('./db')
    await db.deleteReport('report-1')
    const image = { id: 'image-1', blob: new Blob(['data']) }
    await expect(db.saveExpenseWithImage(makeExpense({ imageId: image.id }), [image], [])).rejects.toThrow(
      db.ReportGoneError,
    )
    expect(await db.listAllExpenses()).toEqual([])
    expect(await db.getImage(image.id)).toBeUndefined()
  })

  // Safari's private windows refuse photos, and the transaction itself says
  // only that it was aborted. The app told people "something went wrong".
  it("passes on Safari's own reason when a private window refuses the photo", async () => {
    const db = await import('./db')
    const put = IDBObjectStore.prototype.put
    const refusal = new DOMException('Error preparing Blob/File data to be stored in object store', 'UnknownError')
    const order: string[] = []
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      order.push(this.name)
      const request = put.apply(this, args)
      if (this.name === 'images') {
        Object.defineProperty(request, 'error', { get: () => refusal, set: () => {} })
        queueMicrotask(() => request.transaction!.abort())
      }
      return request
    })
    const made = { id: 'made', name: 'New', createdAt: 2 }
    const image = { id: 'image-1', blob: new Blob(['data']) }
    const err = await db
      .saveExpenseWithImage(makeExpense({ reportId: 'made', imageId: image.id }), [image], [], made)
      .catch((e: unknown) => e)
    spy.mockRestore()
    expect(db.isPrivateWindowError(err)).toBe(true)
    // Photos first: after any other request, the refusal left the database stuck.
    expect(order[0]).toBe('images')
    expect(await db.getReport('made')).toBeUndefined()
  })

  // The new report used to be saved first, so every failed try left an empty one.
  it('leaves no report behind when the expense made with it cannot be saved', async () => {
    const db = await import('./db')
    const put = IDBObjectStore.prototype.put
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = put.apply(this, args)
      if (this.name === 'expenses') this.transaction.abort()
      return request
    })
    const made = { id: 'made', name: 'Expenses, July 2026', createdAt: 2 }
    await expect(db.saveExpenseWithImage(makeExpense({ reportId: 'made' }), [], [], made)).rejects.toThrow()
    spy.mockRestore()
    expect(await db.getReport('made')).toBeUndefined()

    await db.saveExpenseWithImage(makeExpense({ reportId: 'made' }), [], [], made)
    expect(await db.getReport('made')).toEqual(made)
    expect(await db.listExpenses('made')).toHaveLength(1)
  })
  it('replaces the image and drops the old one only after the new one is written', async () => {
    const db = await import('./db')
    const oldImage = { id: 'image-old', blob: new Blob(['old']) }
    await db.saveImage(oldImage)
    await db.saveExpense(makeExpense({ imageId: oldImage.id }))

    const newImage = { id: 'image-new', blob: new Blob(['new']) }
    const updated = makeExpense({ imageId: newImage.id })
    await db.saveExpenseWithImage(updated, [newImage], [oldImage.id])

    expect(await db.getImage(oldImage.id)).toBeUndefined()
    const stored = await db.getImage(newImage.id)
    expect(stored).toBeDefined()
    expect(await db.getExpense(updated.id)).toMatchObject({ imageId: newImage.id })
  })

  it('leaves the existing image untouched when the image is not changed', async () => {
    const db = await import('./db')
    const image = { id: 'image-1', blob: new Blob(['data']) }
    await db.saveImage(image)
    await db.saveExpense(makeExpense({ imageId: image.id }))

    const renamed = makeExpense({ imageId: image.id, title: 'Dinner' })
    await db.saveExpenseWithImage(renamed, [], [])

    expect(await db.getImage(image.id)).toBeDefined()
    expect(await db.getExpense(renamed.id)).toMatchObject({ imageId: image.id, title: 'Dinner' })
  })

  it('adds a first image without needing anything to delete', async () => {
    const db = await import('./db')
    const image = { id: 'image-1', blob: new Blob(['data']) }
    const expense = makeExpense({ imageId: image.id })
    await db.saveExpenseWithImage(expense, [image], [])

    expect(await db.getImage(image.id)).toBeDefined()
    expect(await db.getExpense(expense.id)).toMatchObject({ imageId: image.id })
  })

  it('removes the image entirely when no replacement is given (regression)', async () => {
    const db = await import('./db')
    const image = { id: 'image-1', blob: new Blob(['data']) }
    await db.saveImage(image)
    await db.saveExpense(makeExpense({ imageId: image.id }))

    const withoutImage = makeExpense({ imageId: undefined })
    await db.saveExpenseWithImage(withoutImage, [], [image.id])

    expect(await db.getImage(image.id)).toBeUndefined()
    expect(await db.getExpense(withoutImage.id)).toMatchObject({ imageId: undefined })
  })

  it('replaces every page of a multi-page receipt and drops all of the old pages', async () => {
    const db = await import('./db')
    const oldPages = [
      { id: 'old-1', blob: new Blob(['old1']) },
      { id: 'old-2', blob: new Blob(['old2']) },
    ]
    for (const img of oldPages) await db.saveImage(img)
    await db.saveExpense(makeExpense({ imageId: 'old-1', extraImageIds: ['old-2'] }))

    const newPages = [
      { id: 'new-1', blob: new Blob(['new1']) },
      { id: 'new-2', blob: new Blob(['new2']) },
      { id: 'new-3', blob: new Blob(['new3']) },
    ]
    const updated = makeExpense({ imageId: 'new-1', extraImageIds: ['new-2', 'new-3'] })
    await db.saveExpenseWithImage(updated, newPages, ['old-1', 'old-2'])

    for (const img of oldPages) expect(await db.getImage(img.id)).toBeUndefined()
    for (const img of newPages) expect(await db.getImage(img.id)).toBeDefined()
    expect(await db.getExpense(updated.id)).toMatchObject({ imageId: 'new-1', extraImageIds: ['new-2', 'new-3'] })
  })

  it('leaves the old image and expense untouched when a mid-transaction put throws (regression)', async () => {
    const db = await import('./db')
    const oldImage = { id: 'image-old', blob: new Blob(['old']) }
    await db.saveImage(oldImage)
    await db.saveExpense(makeExpense({ imageId: oldImage.id }))

    // The transaction is aborted after the new image's write has already
    // been queued, as a QuotaExceededError on a later write would abort it.
    // A synchronous throw on the first write (what this used to simulate)
    // happens before anything is queued, so it passed just as well against
    // an implementation with no shared transaction at all.
    const realPut = IDBObjectStore.prototype.put
    let puts = 0
    const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      const request = realPut.apply(this, args)
      // After every write has been queued, as a quota failure would be.
      if (++puts === 2) {
        const tx = this.transaction
        queueMicrotask(() => tx.abort())
      }
      return request
    })
    try {
      const newImage = { id: 'image-new', blob: new Blob(['new']) }
      const updated = makeExpense({ imageId: newImage.id })
      await expect(db.saveExpenseWithImage(updated, [newImage], [oldImage.id])).rejects.toThrow()

      expect(await db.getImage('image-new')).toBeUndefined()
      expect(await db.getImage(oldImage.id)).toBeDefined()
      expect(await db.getExpense('expense-1')).toMatchObject({ imageId: oldImage.id })
    } finally {
      putSpy.mockRestore()
    }
  })
})

describe('deleteExpense', () => {
  it('deletes every page of a multi-page receipt, not just the first', async () => {
    const db = await import('./db')
    const pages = [
      { id: 'page-1', blob: new Blob(['p1']) },
      { id: 'page-2', blob: new Blob(['p2']) },
      { id: 'page-3', blob: new Blob(['p3']) },
    ]
    for (const img of pages) await db.saveImage(img)
    await db.saveExpense(makeExpense({ imageId: 'page-1', extraImageIds: ['page-2', 'page-3'] }))

    await db.deleteExpense('expense-1')

    for (const img of pages) expect(await db.getImage(img.id)).toBeUndefined()
  })
})

describe('deleteReport', () => {
  it('deletes every page of every expense receipt in the report', async () => {
    const db = await import('./db')
    const pages = [
      { id: 'r-page-1', blob: new Blob(['p1']) },
      { id: 'r-page-2', blob: new Blob(['p2']) },
    ]
    for (const img of pages) await db.saveImage(img)
    await db.saveReport({ id: 'report-1', name: 'Trip', createdAt: Date.now() })
    await db.saveExpense(makeExpense({ imageId: 'r-page-1', extraImageIds: ['r-page-2'] }))

    await db.deleteReport('report-1')

    for (const img of pages) expect(await db.getImage(img.id)).toBeUndefined()
    expect(await db.getExpense('expense-1')).toBeUndefined()
  })
})

describe('listExpenses', () => {
  it('sorts by date rather than position', async () => {
    const db = await import('./db')
    await db.saveExpense(makeExpense({ id: 'later', date: '2026-07-20', position: 0 }))
    await db.saveExpense(makeExpense({ id: 'earlier', date: '2026-07-18', position: 1 }))
    const list = await db.listExpenses('report-1')
    expect(list.map((e) => e.id)).toEqual(['earlier', 'later'])
  })
})

describe('nextPosition', () => {
  it('returns one past the highest position even when date-sort reorders the list (regression)', async () => {
    const db = await import('./db')
    // Position 5 sorts first here because its date is earlier, so a naive
    // "last item in the sorted list" read would wrongly return 1 (0 + 1).
    await db.saveExpense(makeExpense({ id: 'a', date: '2026-07-20', position: 0 }))
    await db.saveExpense(makeExpense({ id: 'b', date: '2026-07-18', position: 5 }))
    expect(await db.nextPosition('report-1')).toBe(6)
  })
})

// Safari erases a stored photo's file with its record, so an Undo that kept
// only the reference failed, or brought a report back with nothing in it. The
// fake database keeps the file, so what is checked here is that the bytes are
// read before the delete.
describe('the copy kept for Undo', () => {
  it('holds the bytes of every page, not a reference to the stored file', async () => {
    const db = await import('./db')
    await db.saveReport({ id: 'report-1', name: 'Trip', createdAt: 1 })
    await db.saveImage({ id: 'p1', blob: new Blob(['one'], { type: 'image/jpeg' }) })
    await db.saveImage({ id: 'p2', blob: new Blob(['two'], { type: 'image/jpeg' }) })
    await db.saveExpense(makeExpense({ imageId: 'p1', extraImageIds: ['p2'] }))
    const read = vi.spyOn(Blob.prototype, 'arrayBuffer')

    const snapshot = await db.snapshotReport('report-1')
    expect(read).toHaveBeenCalledTimes(2)
    read.mockRestore()

    await db.deleteReport('report-1')
    await db.restoreSnapshot(snapshot)
    expect(await db.listExpenses('report-1')).toHaveLength(1)
    const back = await db.getImage('p2')
    expect(back!.blob.type).toBe('image/jpeg')
    expect(await back!.blob.text()).toBe('two')
  })

  it('still brings the rest back when one page can no longer be read', async () => {
    const db = await import('./db')
    await db.saveImage({ id: 'p1', blob: new Blob(['one']) })
    await db.saveImage({ id: 'p2', blob: new Blob(['two']) })
    await db.saveExpense(makeExpense({ imageId: 'p1', extraImageIds: ['p2'] }))
    const read = vi.spyOn(Blob.prototype, 'arrayBuffer').mockRejectedValueOnce(new Error('NotReadableError'))
    const snapshot = await db.snapshotExpense('expense-1')
    read.mockRestore()
    expect(snapshot.expenses).toHaveLength(1)
    expect(snapshot.images.map((i) => i.id)).toEqual(['p2'])
  })
})

describe('updateReport', () => {
  it('changes the report as it is stored now, and never brings back a deleted one', async () => {
    const db = await import('./db')
    await db.saveReport({ id: 'r1', name: 'Trip', createdAt: 1 })
    await db.updateReport('r1', (r) => ({ ...r, dailyMealAllowance: 55 }))
    expect(await db.updateReport('r1', (r) => ({ ...r, exportedAt: 9 }))).toEqual({
      id: 'r1',
      name: 'Trip',
      createdAt: 1,
      dailyMealAllowance: 55,
      exportedAt: 9,
    })
    await db.deleteReport('r1')
    expect(await db.updateReport('r1', (r) => ({ ...r, name: 'Back' }))).toBeUndefined()
    expect(await db.listReports()).toEqual([])
  })
})
