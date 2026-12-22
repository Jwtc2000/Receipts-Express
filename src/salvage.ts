import type { Expense, ReceiptImage, Report } from './types'
import {
  APP_ID,
  BACKUP_VERSION,
  EMPTY_IMAGE_RE,
  LEGACY_APP_IDS,
  MAX_EXPENSES,
  MAX_FILE_BYTES,
  MAX_IMAGES,
  MAX_REPORTS,
  MAX_TOTAL_IMAGE_BYTES,
  decodeBackupImage,
  isPlainObject,
  isValidExpense,
  isValidProfile,
  isValidReport,
  pickExpense,
  pickProfile,
  pickReport,
  type BackupPlan,
} from './backup'
import { listAllExpenses, listImageIds, listReports } from './db'
import { makeRecoveredReport } from './filing'
import { MAX_PROJECTS, type Profile } from './profile'

// Reading what is left of a damaged backup.
//
// A backup is one JSON document, so a file cut off part-way (a full disk, a
// download or a sync that stopped), or with one bad byte in it, is refused
// whole by JSON.parse. It may be someone's only copy. validateBackup stays as
// strict as it was; this runs after it has refused a file, and reads the
// records one at a time, past the ones it can't. Every record and photo goes
// through the same checks as in a sound file, and nothing is written.
//
// A record is recognised by its fields rather than by where it stands, so a
// damaged list does not take the next one with it.

type Section = 'reports' | 'expenses' | 'images' | 'profile'

/** A key of the outer document. Records have no field by any of these names. */
const SECTION_RE = /"(reports|expenses|images|profile)"\s*:/g
/**
 * The start of an object. Inside a JSON string a quote is written as \", so
 * this can't match the start of something typed into a note.
 */
const OBJECT_RE = /\{\s*"/g
/** What may stand between the strings and braces of a record. */
const BETWEEN_RE = /^[\s\w.+\-:,[\]]*$/

/**
 * Where the object starting at `start` ends (just past its brace), -1 if it is
 * broken, or null if the text runs out first. Checked as it goes, so a lost
 * quote is noticed at the next one instead of at the end of the file.
 */
function endOfObject(text: string, start: number): number | null {
  const next = /["{}]/g
  let depth = 0
  let at = start
  for (;;) {
    next.lastIndex = at
    const found = next.exec(text)
    if (!found) return BETWEEN_RE.test(text.slice(at, at + 1000)) ? null : -1
    const i = found.index
    if (i - at > 1000 || !BETWEEN_RE.test(text.slice(at, i))) return -1
    if (found[0] === '{') {
      // Records hold no list of objects: this is the next record, and the end
      // of the one being read is gone.
      if (depth > 0 && !/:\s*$/.test(text.slice(Math.max(start, i - 20), i))) return -1
      // A report's exchange rates are the deepest a record goes. Followed
      // further, a small file of nothing but openings froze the app: each one
      // was read to the end of the file.
      if (depth === 2) return -1
      depth++
      at = i + 1
    } else if (found[0] === '}') {
      at = i + 1
      if (--depth === 0) return at
    } else {
      let close = i
      do {
        close = text.indexOf('"', close + 1)
        if (close === -1) return null
      } while (isEscaped(text, close))
      at = close + 1
      if (at < text.length && !/[\s:,}\]]/.test(text[at])) return -1
    }
  }
}

function isEscaped(text: string, quote: number): boolean {
  let slashes = 0
  while (text[quote - 1 - slashes] === '\\') slashes++
  return slashes % 2 === 1
}

/** Which kind of record this is, going by the fields only that kind has. */
function kindOf(v: Record<string, unknown>): Section | null {
  if ('dataUrl' in v) return 'images'
  if ('reportId' in v) return 'expenses'
  if ('projects' in v || 'employeeId' in v) return 'profile'
  if ('name' in v && 'createdAt' in v) return 'reports'
  return null
}

interface Found {
  reports: unknown[]
  expenses: unknown[]
  images: unknown[]
  profile: unknown
  /** Records that start but can't be parsed, by the list they were in. */
  broken: Record<Section, number>
  sections: Set<Section>
  cutOffIn: Section | null
}

function scan(text: string): Found {
  const found: Found = {
    reports: [],
    expenses: [],
    images: [],
    profile: undefined,
    broken: { reports: 0, expenses: 0, images: 0, profile: 0 },
    sections: new Set(),
    cutOffIn: null,
  }
  let section = 'reports' as Section
  const passOver = (gap: string) => {
    for (const [, name] of gap.matchAll(SECTION_RE)) {
      section = name as Section
      found.sections.add(section)
    }
  }
  // Past the outer brace. `read` is the end of what has been accounted for.
  let read = 1
  let ranOut: Section | null = null
  for (;;) {
    OBJECT_RE.lastIndex = read
    const start = OBJECT_RE.exec(text)?.index ?? -1
    if (start === -1) break
    passOver(text.slice(read, start))
    const end = endOfObject(text, start)
    let record: unknown
    if (end !== null && end !== -1) {
      try {
        record = JSON.parse(text.slice(start, end))
      } catch {
        // A stray control character, or a number that isn't one.
      }
    }
    if (isPlainObject(record) && end !== null) {
      // One that ran out of text before this was only broken, not the last.
      if (ranOut) found.broken[ranOut]++
      ranOut = null
      const kind = kindOf(record)
      if (kind === 'profile') found.profile ??= record
      else if (kind) found[kind].push(record)
      read = end
      continue
    }
    // An object inside a record that is itself broken has been counted.
    const nested = /:\s*$/.test(text.slice(Math.max(0, start - 20), start))
    if (!nested || section === 'profile') {
      if (end === null) ranOut ??= section
      else found.broken[section]++
    }
    read = start + 1
  }
  const rest = text.slice(read)
  passOver(rest)
  // The profile comes last, so everything else was there if it was reached.
  const closed = found.sections.has('profile') || (!ranOut && /\]\s*\}\s*$/.test(rest))
  if (!closed) found.cutOffIn = ranOut ?? section
  return found
}

/**
 * What can still be read of a damaged backup, as a plan like validateBackup's
 * with `damage` saying what is lost. Null when there is nothing to restore, or
 * the file is not one this version of the app should read.
 */
export async function salvageBackup(file: File): Promise<BackupPlan | null> {
  if (file.size > MAX_FILE_BYTES) return null
  const text = await file.text()
  // The app writes its id and the format version first.
  const head = text.slice(0, 1000)
  const app = /^\s*\{[^{[]*?"app"\s*:\s*"([^"]*)"/.exec(head)?.[1]
  if (app !== APP_ID && !(app && LEGACY_APP_IDS.includes(app))) return null
  if (Number(/"version"\s*:\s*(\d+)/.exec(head)?.[1] ?? BACKUP_VERSION) > BACKUP_VERSION) return null

  const found = scan(text)
  if (found.reports.length > MAX_REPORTS || found.expenses.length > MAX_EXPENSES || found.images.length > MAX_IMAGES) {
    return null
  }

  let duplicates = 0
  const firstOnly = <T extends { id: string }>(records: T[]): T[] => {
    const seen = new Set<string>()
    return records.filter((r) => {
      if (seen.has(r.id)) {
        duplicates++
        return false
      }
      seen.add(r.id)
      return true
    })
  }
  const goodReports = firstOnly(found.reports.filter(isValidReport))
  const goodExpenses = firstOnly(found.expenses.filter(isValidExpense))

  let totalImageBytes = 0
  const pages = new Map<string, ReceiptImage>()
  for (const raw of found.images) {
    if (isPlainObject(raw) && typeof raw.dataUrl === 'string' && EMPTY_IMAGE_RE.test(raw.dataUrl)) continue
    let image: ReceiptImage
    try {
      image = decodeBackupImage(raw, 0)
    } catch {
      // Damaged, or not a picture: its expense is told as missing a page.
      continue
    }
    totalImageBytes += image.blob.size
    if (totalImageBytes > MAX_TOTAL_IMAGE_BYTES) return null
    if (!pages.has(image.id)) pages.set(image.id, image)
  }

  const [hereReports, hereExpenses, hereImages] = await Promise.all([listReports(), listAllExpenses(), listImageIds()])
  const reportsHere = new Set(hereReports.map((r) => r.id))
  const expensesHere = new Map(hereExpenses.map((e) => [e.id, e]))
  const imagesHere = new Set(hereImages)
  const pageIds = (e: { imageId?: string; extraImageIds?: string[] }) =>
    [e.imageId, ...(e.extraImageIds ?? [])].filter((id): id is string => !!id)
  const lostPages = (e: Expense) => pageIds(e).filter((id) => !pages.has(id) && !imagesHere.has(id)).length

  const reports: Report[] = goodReports.map(pickReport)
  const reportIds = new Set([...reports.map((r) => r.id), ...reportsHere])
  const recovered = makeRecoveredReport()
  let keptHere = 0
  let regrouped = 0
  let missingImages = 0
  let unreadableAmounts = 0
  const expenses: Expense[] = []
  for (const raw of goodExpenses) {
    let expense = pickExpense(raw)
    const here = expensesHere.get(expense.id)
    const lost = lostPages(expense)
    // Replacing this one would take away the photo it has now and bring
    // nothing in its place.
    if (here && lost > 0 && reportsHere.has(here.reportId)) {
      keptHere++
      continue
    }
    if (!reportIds.has(expense.reportId)) {
      // Already brought back once from this file: leave it where it was put.
      if (here && reportsHere.has(here.reportId)) {
        expense = { ...expense, reportId: here.reportId }
      } else {
        expense = { ...expense, reportId: recovered.id }
        regrouped++
      }
    }
    missingImages += lost
    if (raw.amount === null) unreadableAmounts++
    expenses.push(expense)
  }
  if (regrouped > 0) reports.push(recovered)
  if (reports.length === 0 && expenses.length === 0) return null

  // Pages of an expense kept as it is here are not without an owner.
  const owned = new Set(goodExpenses.flatMap(pageIds))
  const written = new Set(expenses.flatMap(pageIds))

  let profile: Profile | null = null
  if (isValidProfile(found.profile) && found.profile.projects.length <= MAX_PROJECTS) {
    profile = pickProfile(found.profile)
  }

  return {
    reports,
    expenses,
    images: [...pages.values()].filter((img) => written.has(img.id)),
    profile,
    exportedAt: /"exportedAt"\s*:\s*"([^"]*)"/.exec(head)?.[1] ?? '',
    counts: {
      reports: reports.length,
      expenses: expenses.length,
      overwrites:
        reports.filter((r) => reportsHere.has(r.id)).length + expenses.filter((e) => expensesHere.has(e.id)).length,
      missingImages,
      skippedExpenses: 0,
      unreadableAmounts,
      clearedAllowances: goodReports.filter((r) => r.dailyMealAllowance === null).length,
    },
    damage: {
      cutOffIn: found.cutOffIn === 'profile' ? null : found.cutOffIn,
      unreadableReports: found.broken.reports + found.reports.length - found.reports.filter(isValidReport).length,
      unreadableExpenses: found.broken.expenses + found.expenses.length - found.expenses.filter(isValidExpense).length,
      duplicates,
      regrouped,
      keptHere,
      unownedImages: [...pages.keys()].filter((id) => !owned.has(id)).length,
      profileLost: !profile && (found.sections.has('profile') || found.cutOffIn !== null),
    },
  }
}
