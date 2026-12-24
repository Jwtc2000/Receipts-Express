import type { Expense, ReceiptImage, Report } from './types'
import { compareIsoDates, currencyOf, daysBetween, formatShortDate, isCurrencyCode, isEntryDate, newId, todayIso } from './types'
import { getImage, imageSizes, isPrivateWindowError, PRIVATE_WINDOW_MESSAGE, listAllExpenses, listReports, saveBatch } from './db'
import { fileTogether, makeReportFor, NEW_REPORT, NEW_REPORT_PREFIX, newReportName, SLACK_DAYS } from './filing'
import {
  captureErrorMessage,
  categoryUsedAt,
  currencyUsedIn,
  openReceiptFile,
  readDetails,
  type CapturedFile,
} from './capture'
import { loadReader, type ExtractedReceipt } from './ocr'
import { guessCategory } from './categoryGuess'
import { asksAboutDate } from './receiptLocale'
import { isPdfFile } from './pdfDetect'

/**
 * Adding many receipts at once: a week of photos picked together, each read on
 * the device and filed by its date.
 *
 * One file at a time, start to finish. A phone photo is 50 to 190 MB once
 * decoded, so twenty opened together would have iOS close the page. Each
 * receipt is saved as soon as it is read, for the same reason: whatever closes
 * the page part-way, the receipts read so far are already in their report.
 */

export type BatchStatus = 'waiting' | 'reading' | 'added' | 'already' | 'failed'

export interface BatchItem {
  key: number
  fileName: string
  status: BatchStatus
  /** The expense this file became, or for 'already' the one that has this receipt. */
  expenseId?: string
  /** Why a file was not added. */
  message?: string
  /** The total did not come from a line labelled as one (see ocr.ts). */
  totalIsGuess?: boolean
  /** The date the scan read, and the same with day and month the other way round (see ocr.ts). */
  readDate?: string
  otherDate?: string
  /** The receipt looks foreign, and whether its currency could be read. */
  isForeign?: boolean
  noCurrency?: boolean
  /** The person has opened this expense from the list since it was added. */
  seen?: boolean
}

export interface BatchState {
  items: BatchItem[]
  running: boolean
  /** Added to this report whatever the dates; unset, filed by date. */
  reportId?: string
  /** The report made for this batch, if one was. */
  madeReportId?: string
  /** How far through the current receipt, 0 to 100. */
  pct: number
  /** Why it ended before every file was read; the rest are still 'waiting'. */
  problem?: string
}

export function newBatch(files: { name: string }[], reportId?: string): BatchState {
  return {
    items: files.map((f, key) => ({ key, fileName: f.name, status: 'waiting' })),
    running: false,
    reportId,
    pct: 0,
  }
}

/** Thrown inside the run when it is stopped. */
class Stopped extends Error {}

/** `work`, or Stopped as soon as the signal says so: a scan can't be interrupted, only left behind. */
function orStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new Stopped())
    if (signal.aborted) stop()
    signal.addEventListener('abort', stop, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

async function sameBytes(a: Blob, b: Blob): Promise<boolean> {
  if (a.size !== b.size) return false
  const [x, y] = (await Promise.all([a.arrayBuffer(), b.arrayBuffer()])).map((buf) => new Uint8Array(buf))
  return x.every((byte, i) => byte === y[i])
}

/** The expense that already holds exactly these pages, if any. */
async function holderOf(pages: Blob[], sizes: Map<string, number>, expenses: Expense[]): Promise<Expense | undefined> {
  for (const [id, size] of sizes) {
    if (size !== pages[0].size) continue
    const holder = expenses.find((e) => e.imageId === id)
    if (!holder) continue
    const ids = [id, ...(holder.extraImageIds ?? [])]
    if (ids.length !== pages.length || ids.some((page, i) => sizes.get(page) !== pages[i].size)) continue
    let same = true
    for (let i = 0; same && i < ids.length; i++) {
      const stored = await getImage(ids[i])
      same = !!stored && (await sameBytes(stored.blob, pages[i]))
    }
    if (same) return holder
  }
  return undefined
}

const STORAGE_FULL =
  "This device's storage is full, so the rest weren't added. Free up space, then add the rest."
const READER_MISSING =
  "Couldn't load the part of the app that reads receipts. If you're offline, connect once so it can load, then try again."

/**
 * Read every waiting file in `batch` and save it, reporting each step through
 * `onChange`. `files` holds the picked files by item key; each is let go of
 * once it is done with. Never rejects: what went wrong is in the state.
 */
export async function runBatch(
  batch: BatchState,
  files: Map<number, File>,
  onChange: (state: BatchState) => void,
  signal: AbortSignal,
): Promise<BatchState> {
  let state: BatchState = { ...batch, running: true, problem: undefined, pct: 0 }
  const update = (patch: Partial<BatchState>) => {
    state = { ...state, ...patch }
    onChange(state)
  }
  const updateItem = (key: number, patch: Partial<BatchItem>) =>
    update({ pct: 0, items: state.items.map((it) => (it.key === key ? { ...it, ...patch } : it)) })
  update({})

  let current: number | null = null
  try {
    // Found out before the first photo rather than after the last: without
    // the reader every receipt would be added blank.
    if (state.items.some((it) => it.status === 'waiting' && !isPdfFile(files.get(it.key)!))) {
      try {
        await orStopped(loadReader(), signal)
      } catch (err) {
        if (err instanceof Stopped) throw err
        update({ running: false, problem: READER_MISSING })
        return state
      }
    }
    const sizes = await imageSizes()

    for (const { key } of state.items.filter((it) => it.status === 'waiting')) {
      const file = files.get(key)
      if (!file) continue
      if (signal.aborted) throw new Stopped()
      current = key
      updateItem(key, { status: 'reading', message: undefined })

      let captured: CapturedFile
      try {
        captured = await orStopped(openReceiptFile(file), signal)
      } catch (err) {
        if (err instanceof Stopped) throw err
        files.delete(key)
        updateItem(key, { status: 'failed', message: captureErrorMessage(err, isPdfFile(file)) })
        continue
      }

      const holder = await holderOf(captured.pages, sizes, await listAllExpenses())
      if (holder) {
        files.delete(key)
        updateItem(key, { status: 'already', expenseId: holder.id })
        continue
      }

      let found: Partial<ExtractedReceipt> = {}
      try {
        found = await orStopped(
          readDetails(captured, (pct) => {
            if (current === key && state.running) update({ pct })
          }),
          signal,
        )
      } catch (err) {
        if (err instanceof Stopped) throw err
        // The picture is still a receipt: it is added with its details blank.
      }

      const images: ReceiptImage[] = captured.pages.map((blob) => ({ id: newId(), blob }))
      const [first, ...rest] = images
      const merchant = found.merchant ?? ''
      const expense: Expense = {
        id: newId(),
        reportId: '',
        position: 0,
        title: merchant || 'Receipt',
        merchant,
        amount: found.total ?? 0,
        currency: found.currency ?? '',
        date: found.date && isEntryDate(found.date) ? found.date : '',
        ...(found.time ? { time: found.time } : {}),
        category: guessCategory(merchant, found.rawText ?? '') ?? 'Other',
        notes: '',
        imageId: first.id,
        ...(rest.length ? { extraImageIds: rest.map((img) => img.id) } : {}),
        createdAt: Date.now(),
        personalAmount: 0,
      }
      try {
        const madeReportId = await place(state, expense, images, found.dollarSign)
        state = { ...state, madeReportId }
      } catch (err) {
        if ((err as DOMException)?.name === 'QuotaExceededError') {
          updateItem(key, { status: 'waiting' })
          update({ running: false, problem: STORAGE_FULL })
          return state
        }
        if (isPrivateWindowError(err)) {
          updateItem(key, { status: 'waiting' })
          update({ running: false, problem: PRIVATE_WINDOW_MESSAGE })
          return state
        }
        files.delete(key)
        updateItem(key, { status: 'failed', message: "Couldn't save this one. Try adding it again." })
        continue
      }
      for (const img of images) sizes.set(img.id, img.blob.size)
      files.delete(key)
      updateItem(key, {
        status: 'added',
        expenseId: expense.id,
        totalIsGuess: found.totalIsGuess,
        readDate: found.date,
        otherDate: found.otherDate,
        isForeign: found.isForeign,
        noCurrency: !found.currency,
      })
    }
    update({ running: false })
  } catch (err) {
    if (current !== null && state.items.some((it) => it.key === current && it.status === 'reading')) {
      updateItem(current, { status: 'waiting' })
    }
    update({
      running: false,
      problem: err instanceof Stopped ? undefined : 'Something went wrong, so the rest were not added.',
    })
  }
  return state
}

/**
 * Save one more receipt of the batch, moving the ones before it if it shows
 * where they belong (see fileTogether). Everything is read again each time:
 * the person may have changed a report in another tab. Returns the id of the
 * report made for the batch, if there is one.
 */
async function place(state: BatchState, added: Expense, images: ReceiptImage[], dollarSign?: boolean): Promise<string | undefined> {
  const [allReports, allExpenses] = await Promise.all([listReports(), listAllExpenses()])
  // One the person has opened stays where they left it.
  const batchIds = new Set(state.items.filter((it) => it.status === 'added' && !it.seen).map((it) => it.expenseId))
  const others = allExpenses.filter((e) => !batchIds.has(e.id))
  const mine = [...allExpenses.filter((e) => batchIds.has(e.id)).sort((a, b) => a.createdAt - b.createdAt), added]
  const made = allReports.find((r) => r.id === state.madeReportId)
  const reports = allReports.filter((r) => r !== made)

  const chosen = state.reportId && reports.some((r) => r.id === state.reportId) ? state.reportId : undefined
  const targets = chosen
    ? mine.map(() => chosen)
    : fileTogether(
        reports,
        others,
        mine.map((e) => e.date),
      )

  // The new report is named for the month most of its receipts are from.
  const forNew = mine.filter((_, i) => targets[i] === NEW_REPORT)
  let report: Report | undefined
  if (forNew.length) {
    const months = new Map<string, string[]>()
    for (const { date } of forNew) if (date) months.set(date.slice(0, 7), [...(months.get(date.slice(0, 7)) ?? []), date])
    const usual = [...months.values()].reduce((a, b) => (b.length > a.length ? b : a), [])[0] ?? ''
    // A name someone typed is left alone.
    const named = made && !made.name.startsWith(NEW_REPORT_PREFIX)
    report = made ? { ...made, name: named ? made.name : newReportName(usual) } : makeReportFor(usual)
  }

  const changed: Expense[] = []
  mine.forEach((expense, i) => {
    const reportId = targets[i] === NEW_REPORT ? report!.id : targets[i]
    if (expense !== added && expense.reportId === reportId) return
    const inReport = [...others, ...mine].filter((e) => e !== expense && e.reportId === reportId)
    const next: Expense = {
      ...expense,
      reportId,
      position: inReport.reduce((max, e) => Math.max(max, e.position), -1) + 1,
    }
    if (expense === added) {
      // Not every receipt says its currency; a trip's receipts are most
      // often in the one its others are in.
      const currency = currencyUsedIn([...others, ...changed, ...mine.slice(0, i)], reportId, dollarSign)
      next.currency ||= currency && isCurrencyCode(currency) ? currency : 'USD'
      next.category = categoryUsedAt(allExpenses, next.merchant) ?? next.category
    }
    mine[i] = next
    changed.push(next)
  })
  const dropReportId = made && !report && !others.some((e) => e.reportId === made.id) ? made.id : undefined
  await saveBatch({
    report: report && report.name !== made?.name ? report : undefined,
    dropReportId,
    expenses: changed,
    images,
  })
  return report?.id ?? (dropReportId ? undefined : made?.id)
}

// ---- What to look at afterwards ----

/** Further than this from every other receipt in its report, a date is worth a second look. */
const FAR_DAYS = 7

/** An earlier expense this one looks like a second copy of: same day, amount and, where both have one, merchant and time. */
export function duplicateOf(expense: Expense, all: Expense[]): Expense | undefined {
  if (!expense.date || !expense.amount) return undefined
  const key = (s: string) => s.trim().toLowerCase()
  const alike = (a: string | undefined, b: string | undefined) => !a || !b || key(a) === key(b)
  return all.find(
    (e) =>
      e.id !== expense.id &&
      (e.createdAt < expense.createdAt || (e.createdAt === expense.createdAt && e.id < expense.id)) &&
      e.date === expense.date &&
      e.amount === expense.amount &&
      key(e.currency) === key(expense.currency) &&
      alike(e.merchant, expense.merchant) &&
      alike(e.time, expense.time),
  )
}

/** The date with its day and month the other way round, when that is a different, real date. */
function swapped(date: string): string | null {
  const [y, m, d] = date.split('-')
  return Number(d) <= 12 && d !== m ? `${y}-${d}-${m}` : null
}

const SWAPPED = 'Day and month may be swapped'

/** What is odd about an expense's date, if anything: most often a misread digit. */
export function dateDoubt(expense: Expense, report: Report | undefined, all: Expense[]): string | null {
  const { date } = expense
  if (!date || !isEntryDate(date)) return null
  // 03/11/2026 is March 11 in the US and 3 November in Europe, and the
  // receipt doesn't always say which it is.
  const other = swapped(date)
  const future = daysBetween(todayIso(), date) > 1
  const { startDate, endDate } = report ?? {}
  if (startDate && isEntryDate(startDate)) {
    const end = endDate && isEntryDate(endDate) && compareIsoDates(endDate, startDate) > 0 ? endDate : startDate
    const outside = (day: string) =>
      daysBetween(startDate, day) < -SLACK_DAYS || (!!endDate && daysBetween(end, day) > SLACK_DAYS)
    if (outside(date)) return other && !outside(other) ? SWAPPED : 'Outside the trip dates'
    return future ? 'Date is in the future' : null
  }
  const others = all.filter((e) => e.id !== expense.id && e.reportId === expense.reportId && isEntryDate(e.date))
  const near = (day: string, dates: string[]) => dates.some((d) => Math.abs(daysBetween(d, day)) <= FAR_DAYS)
  const dates = others.map((e) => e.date)
  const far = others.length >= 2 && !near(date, dates)
  if (!far && !future) return null
  // Compared with the others swapped too: a whole trip may have been misread.
  if (other && near(other, [...dates, ...dates.flatMap((d) => swapped(d) ?? [])])) return SWAPPED
  return future ? 'Date is in the future' : 'Date is far from the others'
}

/**
 * What to check on an expense the batch added. What is missing shows until it
 * is filled in; what only looks odd shows until the person has opened it.
 */
export function itemDoubts(item: BatchItem, expense: Expense, report: Report | undefined, all: Expense[]): string[] {
  const doubts: string[] = []
  if (!expense.date) doubts.push('No date')
  if (!expense.amount) doubts.push('No amount')
  if (!expense.merchant && expense.title === 'Receipt') doubts.push('No merchant')
  if (item.seen) return doubts
  if (item.totalIsGuess && expense.amount) doubts.push('Check the amount')
  // With none on the receipt, it was given the one its report's others are in.
  // That made a US receipt with no "$" on it pounds, in the middle of a trip.
  if (item.noCurrency && (item.isForeign || currencyOf(expense.currency) !== 'USD')) doubts.push('Check the currency')
  // Naming the other date says more than that the two may be swapped.
  if (item.otherDate && expense.date === item.readDate && asksAboutDate(item, expense.currency)) {
    doubts.push(`Or ${formatShortDate(item.otherDate)}?`)
  } else {
    const date = dateDoubt(expense, report, all)
    if (date) doubts.push(date)
  }
  if (duplicateOf(expense, all)) doubts.push('Possible duplicate')
  return doubts
}
