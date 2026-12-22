import type { Expense } from './types'
import { CATEGORIES, currencyOf } from './types'
import { compressImage } from './image'
import { isPdfFile } from './pdfDetect'
import { extractReceipt, receiptFromText, type ExtractedReceipt } from './ocr'
import { hasDollarSign } from './receiptLocale'

/**
 * Turning a picked photo or PDF into receipt pages and details. Shared by the
 * expense editor (one receipt, reviewed before it is saved) and by adding many
 * at once (batch.ts).
 */

/** The PDF reader itself could not be loaded, as opposed to the file being bad. */
class PdfReaderUnavailable extends Error {
  constructor() {
    super('PDF reader unavailable')
    this.name = 'PdfReaderUnavailable'
  }
}

// What PDF.js calls a file it cannot open: encrypted, malformed, or empty.
const BAD_PDF_ERRORS = new Set(['PasswordException', 'InvalidPDFException', 'MissingPDFException'])

/**
 * The message for a receipt that could not be attached. A PDF failure used
 * to be blamed on the file every time, including when the cause was the PDF
 * reader failing to load, which no other file would have fixed.
 */
export function captureErrorMessage(err: unknown, isPdf: boolean): string {
  const name = err instanceof Error ? err.name : ''
  if (name === 'PdfTooManyPages' && err instanceof Error) return err.message
  if (!isPdf) return "Couldn't process that photo — try again, or pick a different image."
  if (BAD_PDF_ERRORS.has(name)) {
    return "Couldn't read that PDF — it may be password-protected or corrupted. Try a different file."
  }
  return "Couldn't open the PDF reader. If you're offline, connect once so it can load, then try again. Photos still work."
}

/** A picked file as it will be stored: its pages, and what a PDF says of itself. */
export interface CapturedFile {
  /** One JPEG per page; never empty. */
  pages: Blob[]
  /** Details read from a PDF's own text, when every page has usable text. */
  fromText: ExtractedReceipt | null
}

/** Render and compress a picked file. Throws when it can't be opened (see captureErrorMessage). */
export async function openReceiptFile(file: File): Promise<CapturedFile> {
  if (!isPdfFile(file)) return { pages: [await compressImage(file)], fromText: null }
  // Loaded on demand so the PDF.js engine — sizeable — never ships to
  // someone who only ever attaches photos.
  let readPdfReceipt: (typeof import('./pdfReceipt'))['readPdfReceipt']
  try {
    ;({ readPdfReceipt } = await import('./pdfReceipt'))
  } catch {
    throw new PdfReaderUnavailable()
  }
  const { pages, text, pagesWithoutText } = await readPdfReceipt(file)
  // A PDF with some pages that are only pictures goes to OCR whole: the total
  // may be on a picture page, and the text pages alone would give a wrong one.
  return { pages, fromText: text && pagesWithoutText === 0 ? receiptFromText(text) : null }
}

/**
 * The details on a receipt: from a PDF's own text when it has it, which is
 * exact; otherwise with on-device OCR, which reads further pages of a scanned
 * PDF only until it finds a total.
 */
export async function readDetails(
  { pages, fromText }: CapturedFile,
  onProgress?: (pct: number) => void,
): Promise<ExtractedReceipt> {
  return fromText ?? (await extractReceipt(pages, onProgress))
}

/** The category last used at this merchant, or null when there is none. */
export function categoryUsedAt(expenses: Expense[], merchant: string): string | null {
  const key = merchant.trim().toLowerCase()
  if (!key) return null
  const match = expenses
    .filter((e) => e.merchant.trim().toLowerCase() === key)
    .reduce<Expense | null>((a, b) => (!a || b.createdAt > a.createdAt ? b : a), null)
  return match && (CATEGORIES as readonly string[]).includes(match.category) ? match.category : null
}

/**
 * The currency a report's receipts were last in, or null when it has none. For
 * a receipt with a bare "$" on it, the last one written that way, or US
 * dollars: the lunch at the airport back home is not in the trip's euros.
 */
export function currencyUsedIn(expenses: Expense[], reportId: string, dollarSign = false): string | null {
  const latest = expenses
    .filter((e) => e.reportId === reportId && (!dollarSign || hasDollarSign(currencyOf(e.currency))))
    .reduce<Expense | null>((a, b) => (!a || b.createdAt > a.createdAt ? b : a), null)
  return latest?.currency.trim().toUpperCase() || (dollarSign ? 'USD' : null)
}
