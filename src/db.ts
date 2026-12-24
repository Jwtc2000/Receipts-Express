import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb'
import type { Report, Expense, ReceiptImage } from './types'
import { sortExpensesByDate } from './types'

interface BestReceiptsDB extends DBSchema {
  reports: {
    key: string
    value: Report
  }
  expenses: {
    key: string
    value: Expense
    indexes: { 'by-report': string }
  }
  images: {
    key: string
    value: ReceiptImage
  }
}

/**
 * A request inside a transaction whose outcome is reported by `tx.done`. If
 * the transaction aborts, every request in it rejects as well; left
 * unhandled, each of those surfaced a second time as a stray rejection.
 */
function quiet(request: Promise<unknown>): void {
  request.catch(() => {})
}

/**
 * Queue the photos of a write, and give back a way to wait for the whole
 * transaction. Call it before any other request in the transaction.
 *
 * In a private window Safari refuses to store a photo. When another request
 * had come first, the transaction then never finished, and every later read
 * and write waited on it for good. And when it does finish, the transaction
 * says only that it was aborted; the photo's own error says why, so that is
 * the one passed on.
 */
function putImages(
  tx: IDBPTransaction<BestReceiptsDB, ('reports' | 'expenses' | 'images')[], 'readwrite'>,
  images: ReceiptImage[],
): () => Promise<void> {
  let refused: unknown
  for (const image of images) {
    tx.objectStore('images')
      .put(image)
      .catch((err: unknown) => {
        refused ??= err
      })
  }
  return () =>
    tx.done.catch((err: unknown) => {
      throw isPrivateWindowError(refused) ? refused : err
    })
}

let dbPromise: Promise<IDBPDatabase<BestReceiptsDB>> | null = null

/**
 * Fired when another tab is upgrading the database and needs this tab to let
 * go of it. main.tsx can listen and ask the user to reload.
 */
export const DB_VERSION_CHANGE_EVENT = 'receipts-express:db-version-change'

function getDB() {
  if (!dbPromise) {
    const opening = openDB<BestReceiptsDB>('best-receipts', 1, {
      // Written against oldVersion so that a version 2 adds its own step
      // below this one instead of re-running it.
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          db.createObjectStore('reports', { keyPath: 'id' })
          const expenses = db.createObjectStore('expenses', { keyPath: 'id' })
          expenses.createIndex('by-report', 'reportId')
          db.createObjectStore('images', { keyPath: 'id' })
        }
      },
      // Another tab wants to upgrade: close this connection so it is not
      // blocked forever, forget it so the next call reopens, and say so.
      blocking() {
        dbPromise = null
        // Closed before the prompt is raised: an unanswered prompt must not
        // keep the other tab's upgrade waiting.
        void opening.then((db) => {
          db.close()
          window.dispatchEvent(new Event(DB_VERSION_CHANGE_EVENT))
        })
      },
      // The browser closed the connection underneath the app. Without this
      // the dead connection stayed cached and every later read and write
      // failed until the page was reloaded.
      terminated() {
        dbPromise = null
      },
    })
    // A failed open is not cached either: the next call tries again.
    dbPromise = opening.catch((err) => {
      dbPromise = null
      throw err
    })
  }
  return dbPromise
}

// ---- Reports ----

export async function listReports(): Promise<Report[]> {
  const db = await getDB()
  const reports = await db.getAll('reports')
  return reports.sort((a, b) => b.createdAt - a.createdAt)
}

export async function getReport(id: string): Promise<Report | undefined> {
  const db = await getDB()
  return db.get('reports', id)
}

export async function saveReport(report: Report): Promise<void> {
  const db = await getDB()
  await db.put('reports', report)
}

/**
 * Change a stored report, starting from what is stored now rather than from a
 * copy a screen read earlier: another tab may have changed it since, and
 * writing the copy back undid that, or brought back a report deleted there.
 * `change` returns null to leave it as it is. Resolves to the report as it is
 * stored afterwards, or undefined when it no longer exists.
 */
export async function updateReport(
  id: string,
  change: (stored: Report) => Report | null,
): Promise<Report | undefined> {
  const db = await getDB()
  const tx = db.transaction('reports', 'readwrite')
  const stored = await tx.store.get(id)
  const updated = stored && change(stored)
  if (updated) quiet(tx.store.put(updated))
  await tx.done
  return updated ?? stored
}

function expenseImageIds(expense: Pick<Expense, 'imageId' | 'extraImageIds'>): string[] {
  return [expense.imageId, ...(expense.extraImageIds ?? [])].filter((id): id is string => !!id)
}

export async function deleteReport(id: string): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['reports', 'expenses', 'images'], 'readwrite')
  // Read inside the transaction, so an expense another tab is saving is either
  // here to be deleted or finds the report gone.
  const expenses = await tx.objectStore('expenses').index('by-report').getAll(id)
  for (const expense of expenses) {
    quiet(tx.objectStore('expenses').delete(expense.id))
    for (const imageId of expenseImageIds(expense)) quiet(tx.objectStore('images').delete(imageId))
  }
  quiet(tx.objectStore('reports').delete(id))
  await tx.done
}

// ---- Expenses ----

export async function getExpense(id: string): Promise<Expense | undefined> {
  const db = await getDB()
  return db.get('expenses', id)
}

export async function listExpenses(reportId: string): Promise<Expense[]> {
  const db = await getDB()
  const expenses = await db.getAllFromIndex('expenses', 'by-report', reportId)
  return sortExpensesByDate(expenses)
}

export async function saveExpense(expense: Expense): Promise<void> {
  const db = await getDB()
  await db.put('expenses', expense)
}

/** The report an expense was to be saved in is gone: another tab deleted it. */
export class ReportGoneError extends Error {
  constructor() {
    super('That report no longer exists')
    this.name = 'ReportGoneError'
  }
}

/**
 * Save an expense together with an optional receipt-image swap (one image
 * per page, for a multi-page PDF receipt), in one transaction: the new
 * images (if any) and the expense record are written, and the old images
 * are only removed once that succeeds. This way a failure (e.g. quota
 * exceeded) aborts the whole write instead of deleting the old receipt
 * pages and losing them before the replacement is safely stored.
 *
 * `newReport` is a report made for this expense, written with it: saved on its
 * own first, it was left behind empty whenever the expense then failed to save.
 *
 * An expense whose report is not stored is refused with ReportGoneError.
 * Nothing in the app lists an expense without its report, so it would look
 * saved and never be seen again.
 */
export async function saveExpenseWithImage(
  expense: Expense,
  newImages: ReceiptImage[],
  staleImageIds: string[],
  newReport?: Report,
): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['reports', 'expenses', 'images'], 'readwrite')
  const finished = putImages(tx, newImages)
  if (newReport) {
    quiet(tx.objectStore('reports').put(newReport))
  } else {
    // A refused photo ends the transaction, and this read with it.
    const found = await tx
      .objectStore('reports')
      .getKey(expense.reportId)
      .catch(async (err: unknown) => {
        await finished()
        throw err
      })
    if (found === undefined) {
      quiet(tx.done)
      tx.abort()
      throw new ReportGoneError()
    }
  }
  quiet(tx.objectStore('expenses').put(expense))
  for (const id of staleImageIds) quiet(tx.objectStore('images').delete(id))
  await finished()
}

/** What one step of adding many receipts writes (see batch.ts). */
export interface BatchWrite {
  /** The report made for the batch, new or renamed. */
  report?: Report
  /** The report made for the batch, when nothing ended up in it. */
  dropReportId?: string
  expenses: Expense[]
  images: ReceiptImage[]
}

/**
 * Write a receipt, its pages and any refiling it caused in one transaction, so
 * a page closed or a full disk part-way leaves no expense without its report
 * and no picture without its expense.
 */
export async function saveBatch({ report, dropReportId, expenses, images }: BatchWrite): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['reports', 'expenses', 'images'], 'readwrite')
  const finished = putImages(tx, images)
  if (report) quiet(tx.objectStore('reports').put(report))
  for (const expense of expenses) quiet(tx.objectStore('expenses').put(expense))
  if (dropReportId) quiet(tx.objectStore('reports').delete(dropReportId))
  await finished()
}

export async function saveExpenses(expenses: Expense[]): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('expenses', 'readwrite')
  for (const expense of expenses) quiet(tx.store.put(expense))
  await tx.done
}

export async function deleteExpense(id: string): Promise<void> {
  const db = await getDB()
  const expense = await db.get('expenses', id)
  const tx = db.transaction(['expenses', 'images'], 'readwrite')
  quiet(tx.objectStore('expenses').delete(id))
  if (expense) for (const imageId of expenseImageIds(expense)) quiet(tx.objectStore('images').delete(imageId))
  await tx.done
}

export async function nextPosition(reportId: string): Promise<number> {
  const expenses = await listExpenses(reportId)
  // listExpenses is sorted by date, not position, so the last entry isn't
  // necessarily the highest position — take the actual max.
  return expenses.length === 0 ? 0 : Math.max(...expenses.map((e) => e.position)) + 1
}

export async function listAllExpenses(): Promise<Expense[]> {
  const db = await getDB()
  return db.getAll('expenses')
}

/** Expenses whose report is not stored, so no screen lists them. */
export async function listHiddenExpenses(): Promise<Expense[]> {
  const db = await getDB()
  const tx = db.transaction(['reports', 'expenses'])
  const [reportIds, expenses] = await Promise.all([
    tx.objectStore('reports').getAllKeys(),
    tx.objectStore('expenses').getAll(),
  ])
  const known = new Set(reportIds)
  return expenses.filter((e) => !known.has(e.reportId))
}

/**
 * Put every hidden expense into `report`, a new one. Before 1.33.2 an expense
 * saved into a report that another tab had just deleted was stored without
 * one, and nothing in the app could show it.
 *
 * They are looked up again inside the transaction, so a second tap, or another
 * tab, finds none left and makes no empty report. Resolves to the expenses
 * moved, and those of them with a receipt page that is no longer stored.
 */
export async function recoverHiddenExpenses(report: Report): Promise<{ moved: Expense[]; photoLost: Expense[] }> {
  const db = await getDB()
  const tx = db.transaction(['reports', 'expenses', 'images'], 'readwrite')
  const [reportIds, expenses, imageIds] = await Promise.all([
    tx.objectStore('reports').getAllKeys(),
    tx.objectStore('expenses').getAll(),
    tx.objectStore('images').getAllKeys(),
  ])
  const known = new Set(reportIds)
  const stored = new Set(imageIds)
  const moved = expenses.filter((e) => !known.has(e.reportId)).map((e) => ({ ...e, reportId: report.id }))
  if (moved.length > 0) quiet(tx.objectStore('reports').put(report))
  for (const expense of moved) quiet(tx.objectStore('expenses').put(expense))
  await tx.done
  return { moved, photoLost: moved.filter((e) => expenseImageIds(e).some((id) => !stored.has(id))) }
}

/** The ids of every stored receipt page. */
export async function listImageIds(): Promise<string[]> {
  const db = await getDB()
  return db.getAllKeys('images')
}

// ---- Images ----

export async function listAllImages(): Promise<ReceiptImage[]> {
  const db = await getDB()
  return db.getAll('images')
}

/**
 * The size of every stored receipt page, by id. One record at a time, so a
 * library of hundreds of photos is never held in memory together.
 */
export async function imageSizes(): Promise<Map<string, number>> {
  const db = await getDB()
  const sizes = new Map<string, number>()
  let cursor = await db.transaction('images').store.openCursor()
  while (cursor) {
    sizes.set(cursor.value.id, cursor.value.blob.size)
    cursor = await cursor.continue()
  }
  return sizes
}

export async function saveImage(image: ReceiptImage): Promise<void> {
  const db = await getDB()
  await db.put('images', image)
}

export async function getImage(id: string): Promise<ReceiptImage | undefined> {
  const db = await getDB()
  return db.get('images', id)
}

export async function deleteImage(id: string): Promise<void> {
  const db = await getDB()
  await db.delete('images', id)
}

/** Every record, read at one moment, so a save in another tab can't fall between two reads. */
export async function readEverything(): Promise<Snapshot> {
  const db = await getDB()
  const tx = db.transaction(['reports', 'expenses', 'images'])
  const [reports, expenses, images] = await Promise.all([
    tx.objectStore('reports').getAll(),
    tx.objectStore('expenses').getAll(),
    tx.objectStore('images').getAll(),
  ])
  return { reports: reports.sort((a, b) => b.createdAt - a.createdAt), expenses, images }
}

/**
 * True when a photo was refused because this is a private window. Safari keeps
 * no files for one, and says so only in the text of an UnknownError.
 */
export function isPrivateWindowError(err: unknown): boolean {
  return /preparing Blob\/File data/i.test((err as Error | null)?.message ?? '')
}

export const PRIVATE_WINDOW_MESSAGE =
  "Couldn't save: this looks like a private window, and Safari doesn't keep photos in one. " +
  'Open Fareleaf in a normal window and add the receipt there. Anything saved in a private window is erased when it closes.'

// ---- Undo ----

/** Records taken out by a delete, kept so the delete can be undone. */
export interface Snapshot {
  reports: Report[]
  expenses: Expense[]
  images: ReceiptImage[]
}

/**
 * The same picture held in memory. A stored photo is a reference to a file the
 * browser keeps, and Safari erases that file when the record is deleted: a
 * copy kept for Undo without its bytes could not be put back.
 */
export async function inMemory(blob: Blob): Promise<Blob> {
  return new Blob([await blob.arrayBuffer()], { type: blob.type })
}

async function imagesOf(expenses: Expense[]): Promise<ReceiptImage[]> {
  const db = await getDB()
  const kept: ReceiptImage[] = []
  for (const id of expenses.flatMap(expenseImageIds)) {
    const img = await db.get('images', id)
    if (!img) continue
    try {
      kept.push({ id, blob: await inMemory(img.blob) })
    } catch {
      // Already unreadable: there is no picture to put back, and it must not
      // stop the rest from coming back.
    }
  }
  return kept
}

/** A report with its expenses and receipt pages, as a delete would remove them. */
export async function snapshotReport(id: string): Promise<Snapshot> {
  const report = await getReport(id)
  const expenses = report ? await listExpenses(id) : []
  return { reports: report ? [report] : [], expenses, images: await imagesOf(expenses) }
}

/** An expense with its receipt pages, as a delete would remove them. */
export async function snapshotExpense(id: string): Promise<Snapshot> {
  const expense = await getExpense(id)
  const expenses = expense ? [expense] : []
  return { reports: [], expenses, images: await imagesOf(expenses) }
}

/** Put back what a delete took, exactly as it was. */
export async function restoreSnapshot(snapshot: Snapshot): Promise<void> {
  await importBackupData(snapshot.reports, snapshot.expenses, snapshot.images)
}

// ---- Backup restore ----

/**
 * Write a restored backup's reports, expenses and images in a single
 * transaction so a bad record can't leave the store partially overwritten.
 */
export async function importBackupData(
  reports: Report[],
  expenses: Expense[],
  images: ReceiptImage[],
): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['reports', 'expenses', 'images'], 'readwrite')
  const expenseStore = tx.objectStore('expenses')
  const imageStore = tx.objectStore('images')
  // None of these is dropped below: every page written here is one a restored
  // expense points at.
  const finished = putImages(tx, images)
  // An expense being overwritten may point at receipt pages the backup's
  // version does not: the photo was replaced, removed or re-paged since the
  // backup was taken. Nothing would reference those pages afterwards, and
  // nothing in the app could ever delete them. Read each one inside this
  // transaction and drop the pages only it pointed at.
  //
  // Kept: every page the restored expenses point at, and every page an
  // expense the restore does not touch points at. Two expenses can share a
  // page id (the app never makes them, but a backup file can carry them),
  // and restoring one must not take the other's receipt away.
  const restoredIds = new Set(expenses.map((e) => e.id))
  const stored = await expenseStore.getAll().catch(async (err: unknown) => {
    await finished()
    throw err
  })
  const keep = new Set(expenses.flatMap((e) => expenseImageIds(e)))
  for (const e of stored) if (!restoredIds.has(e.id)) for (const id of expenseImageIds(e)) keep.add(id)
  for (const old of stored) {
    if (!restoredIds.has(old.id)) continue
    for (const id of expenseImageIds(old)) if (!keep.has(id)) quiet(imageStore.delete(id))
  }
  for (const report of reports) quiet(tx.objectStore('reports').put(report))
  for (const expense of expenses) quiet(expenseStore.put(expense))
  await finished()
}
