import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

/**
 * A new receipt that hasn't been saved yet, kept so that a reload, a crash or
 * the phone closing the app doesn't lose it.
 *
 * In a database of its own, not in `best-receipts`: a new store there needs a
 * new database version, which an older version of the app can't open again.
 * Nothing here is in a report, an export or a backup.
 */

export interface KeptFields {
  /** The report the editor was opened for; absent from the home screen. */
  reportId?: string
  /** A report the person picked in the editor, if they did. */
  pickedReport?: string
  fields: Record<string, string>
  /** The fields typed in by hand, which a scan leaves alone. */
  typed: string[]
  /** What a scan filled in, by field. */
  scanned: Record<string, string>
  autoTitle: string | null
}

export interface KeptDraft extends KeptFields {
  id: string
  savedAt: number
}

/** A photo as its bytes. Safari's engine can lose the file behind a stored Blob (see inMemory in db.ts). */
interface KeptPage {
  type: string
  bytes: ArrayBuffer
}

interface DraftDB extends DBSchema {
  drafts: { key: string; value: KeptDraft }
  pages: { key: string; value: KeptPage[] }
}

const LOCK_PREFIX = 'fareleaf-draft:'

let dbPromise: Promise<IDBPDatabase<DraftDB>> | null = null
function getDB() {
  dbPromise ??= openDB<DraftDB>('fareleaf-unsaved', 1, {
    upgrade(db) {
      db.createObjectStore('drafts', { keyPath: 'id' })
      db.createObjectStore('pages')
    },
    terminated() {
      dbPromise = null
    },
  }).catch((err) => {
    dbPromise = null
    throw err
  })
  return dbPromise
}

const tooLong = () => new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Timed out')), 5000))

// One after another, in the order asked for: a write still under way when the
// receipt is saved must not bring its draft back.
let queue: Promise<unknown> = Promise.resolve()
function inTurn<T>(work: () => Promise<T>, otherwise: T): Promise<T> {
  // Keeping a draft is a safety net. When it can't be done (a private window,
  // full storage) the editor carries on without it.
  // Nor may one that never answers hold up those after it.
  const next = queue.then(() => Promise.race([work(), tooLong()])).catch(() => otherwise)
  queue = next
  return next
}

/** Keep the fields of a draft, and its photos when they are given. */
export function keepDraft(id: string, kept: KeptFields, pages?: Blob[]): Promise<void> {
  return inTurn(async () => {
    const stored = pages && (await Promise.all(pages.map(async (b) => ({ type: b.type, bytes: await b.arrayBuffer() }))))
    const db = await getDB()
    const tx = db.transaction(['drafts', 'pages'], 'readwrite')
    if (stored) void tx.objectStore('pages').put(stored, id)
    void tx.objectStore('drafts').put({ ...kept, id, savedAt: Date.now() })
    await tx.done
  }, undefined)
}

export function dropDraft(id: string): Promise<void> {
  return inTurn(async () => {
    const db = await getDB()
    const tx = db.transaction(['drafts', 'pages'], 'readwrite')
    void tx.objectStore('pages').delete(id)
    void tx.objectStore('drafts').delete(id)
    await tx.done
  }, undefined)
}

/** Drafts nobody has open, newest first. One in another tab is that tab's. */
export function listDrafts(): Promise<KeptDraft[]> {
  return inTurn(async () => {
    const db = await getDB()
    const drafts = await db.getAll('drafts')
    if (drafts.length === 0) return []
    const { held = [] } = (await navigator.locks?.query()) ?? {}
    const open = new Set(held.map((lock) => lock.name))
    return drafts.filter((d) => !open.has(LOCK_PREFIX + d.id)).sort((a, b) => b.savedAt - a.savedAt)
  }, [])
}

export function draftPages(id: string): Promise<Blob[]> {
  return inTurn(async () => {
    const db = await getDB()
    return ((await db.get('pages', id)) ?? []).map((p) => new Blob([p.bytes], { type: p.type }))
  }, [])
}

/**
 * Mark a draft as open in this tab until the returned function is called, or
 * the page goes. Safari's engine keeps a page it has left in memory, still
 * holding its locks, so the mark is taken off as the page is left and put
 * back if it returns.
 */
export function holdDraft(id: string): () => void {
  let release = () => {}
  const hold = () => {
    release()
    const until = new Promise<void>((resolve) => (release = resolve))
    void navigator.locks?.request(LOCK_PREFIX + id, () => until).catch(() => {})
  }
  const letGo = () => release()
  hold()
  window.addEventListener('pagehide', letGo)
  window.addEventListener('pageshow', hold)
  return () => {
    window.removeEventListener('pagehide', letGo)
    window.removeEventListener('pageshow', hold)
    release()
  }
}
