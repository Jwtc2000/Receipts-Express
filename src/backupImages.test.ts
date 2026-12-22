import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetFakeIndexedDB } from './test/idb-reset'

/**
 * A real export of receipt images, read back by a real restore.
 *
 * No test used to export an image at all: every round trip carried none, and every
 * image the importer saw was a hand-written data URL. A change to how images
 * are encoded on one side or matched on the other would have left the suite
 * green and the backups unrestorable.
 */
const { shareOrDownloadFile } = vi.hoisted(() => ({ shareOrDownloadFile: vi.fn() }))
vi.mock('./share', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./share')>()),
  shareOrDownloadFile,
}))

// FileReader, which the real blobToDataURL uses, does not exist outside a
// browser, and under jsdom the fake IndexedDB cannot store a Blob at all. So
// the test runs in Node with this stand-in, which produces the same thing: a
// `data:<type>;base64,` URL of the blob's bytes and type. Everything else on
// both sides of the round trip is the real code.
vi.mock('./image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./image')>()),
  blobToDataURL: async (blob: Blob) =>
    `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`,
}))

beforeEach(() => {
  resetFakeIndexedDB()
  localStorage.clear()
  shareOrDownloadFile.mockReset()
  shareOrDownloadFile.mockResolvedValue(true)
})

describe('backup with receipt images', () => {
  it('restores every page of a multi-page receipt, byte for byte', async () => {
    const db = await import('./db')
    const { exportBackup } = await import('./backup')
    const pages = [
      { id: 'p1', blob: new Blob([new Uint8Array([0xff, 0xd8, 1, 2, 3])], { type: 'image/jpeg' }) },
      { id: 'p2', blob: new Blob([new Uint8Array([0xff, 0xd8, 4, 5, 6, 7])], { type: 'image/jpeg' }) },
    ]
    await db.saveReport({ id: 'r1', name: 'Trip', createdAt: 1 })
    await db.saveExpenseWithImage(
      {
        id: 'e1',
        reportId: 'r1',
        position: 0,
        title: 'Hotel',
        merchant: 'Inn',
        amount: 120,
        currency: 'USD',
        date: '2026-07-18',
        category: 'Lodging',
        notes: '',
        createdAt: 1,
        imageId: 'p1',
        extraImageIds: ['p2'],
      },
      pages,
      [],
    )

    expect(await exportBackup()).toEqual({ unreadable: [] })
    const file = shareOrDownloadFile.mock.calls[0][0] as File

    // A different device: empty storage, same file.
    resetFakeIndexedDB()
    const freshDb = await import('./db')
    const { validateBackup, commitBackup } = await import('./backup')
    const plan = await validateBackup(file)
    expect(plan.images).toHaveLength(2)
    await commitBackup(plan)

    for (const page of pages) {
      const restored = await freshDb.getImage(page.id)
      expect(restored, page.id).toBeDefined()
      expect(restored!.blob.type).toBe('image/jpeg')
      expect(new Uint8Array(await restored!.blob.arrayBuffer())).toEqual(new Uint8Array(await page.blob.arrayBuffer()))
    }
    expect(await freshDb.getExpense('e1')).toMatchObject({ imageId: 'p1', extraImageIds: ['p2'] })
  })

  // One photo the browser had lost failed the whole backup, every time, so
  // none of the other receipts could be saved off the device.
  it('backs up everything else when one photo cannot be read, and says whose it is', async () => {
    const db = await import('./db')
    const { exportBackup, backupResult, lastBackupAt, validateBackup } = await import('./backup')
    await db.saveReport({ id: 'r1', name: 'Trip', createdAt: 1 })
    const expense = {
      reportId: 'r1',
      position: 0,
      merchant: 'Cafe',
      amount: 12,
      currency: 'USD',
      date: '2026-07-18',
      category: 'Meals',
      notes: '',
      createdAt: 1,
    }
    await db.saveExpense({ ...expense, id: 'good', title: 'Taxi', imageId: 'i-good' })
    await db.saveExpense({ ...expense, id: 'bad', title: 'Hotel', imageId: 'i-bad' })
    await db.saveExpense({ ...expense, id: 'empty', title: 'Snack', imageId: 'i-empty' })
    const stored = await db.readEverything()
    vi.spyOn(db, 'readEverything').mockResolvedValueOnce({
      ...stored,
      images: [
        { id: 'i-good', blob: new Blob(['photo'], { type: 'image/jpeg' }) },
        { id: 'i-bad', blob: { size: 5 } as Blob }, // not a Blob: reading it fails
        { id: 'i-empty', blob: new Blob([], { type: 'image/jpeg' }) },
      ],
    })

    const done = await exportBackup()
    expect(done && [...done.unreadable].sort()).toEqual(['Hotel', 'Snack'])
    if (done) expect(backupResult(done)).toMatchObject({ ok: false, text: expect.stringContaining('"Hotel"') })
    // Still due: this one is not a full copy.
    expect(lastBackupAt()).toBeNull()

    const plan = await validateBackup(shareOrDownloadFile.mock.calls[0][0] as File)
    expect(plan.expenses).toHaveLength(3)
    expect(plan.images.map((i) => i.id)).toEqual(['i-good'])
    expect(plan.counts.missingImages).toBe(2)
  })
})
