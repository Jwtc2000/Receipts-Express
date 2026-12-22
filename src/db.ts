import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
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

function expenseImageIds(expense: Pick<Expense, 'imageId' | 'extraImageIds'>): string[] {
  return [expense.imageId, ...(expense.extraImageIds ?? [])].filter((id): id is string => !!id)
}

export async function deleteReport(id: string): Promise<void> {
  const db = await getDB()
  const expenses = await db.getAllFromIndex('expenses', 'by-report', id)
  const tx = db.transaction(['reports', 'expenses', 'images'], 'readwrite')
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

/**
 * Save an expense together with an optional receipt-image swap (one image
 * per page, for a multi-page PDF receipt), in one transaction: the new
 * images (if any) and the expense record are written, and the old images
 * are only removed once that succeeds. This way a failure (e.g. quota
 * exceeded) aborts the whole write instead of deleting the old receipt
 * pages and losing them before the replacement is safely stored.
 */
export async function saveExpenseWithImage(
  expense: Expense,
  newImages: ReceiptImage[],
  staleImageIds: string[],
): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['expenses', 'images'], 'readwrite')
  for (const image of newImages) quiet(tx.objectStore('images').put(image))
  quiet(tx.objectStore('expenses').put(expense))
  for (const id of staleImageIds) quiet(tx.objectStore('images').delete(id))
  await tx.done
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
  for (const image of images) quiet(tx.objectStore('images').put(image))
  if (report) quiet(tx.objectStore('reports').put(report))
  for (const expense of expenses) quiet(tx.objectStore('expenses').put(expense))
  if (dropReportId) quiet(tx.objectStore('reports').delete(dropReportId))
  await tx.done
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
  const stored = await expenseStore.getAll()
  const keep = new Set(expenses.flatMap((e) => expenseImageIds(e)))
  for (const e of stored) if (!restoredIds.has(e.id)) for (const id of expenseImageIds(e)) keep.add(id)
  for (const old of stored) {
    if (!restoredIds.has(old.id)) continue
    for (const id of expenseImageIds(old)) if (!keep.has(id)) void imageStore.delete(id)
  }
  for (const image of images) void imageStore.put(image)
  for (const report of reports) void tx.objectStore('reports').put(report)
  for (const expense of expenses) void expenseStore.put(expense)
  await tx.done
}
