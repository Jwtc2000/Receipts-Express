import type { jsPDF } from 'jspdf'
import type { Report, Expense } from './types'
import { cardCharge, currencyOf, formatMoney, formatDate as formatLocalDate, dayLabel, dayNumbersByDate, isoDateOf, tripRange } from './types'
import { getImage } from './db'
import { blobToDataURL, imageDimensions } from './image'
import { getProfile, profileSummaryLines } from './profile'
import { contrastText, dayColor, type Rgb } from './colors'
import { formatFoodBalance, personalPortion, reportFoodBalance } from './mealAllowance'
import { expenseUsd, reportTotals } from './reportTotals'
import { safeFileName, shareOrDownloadFile } from './share'
import { pdfCanDraw, pdfSafeText } from './pdfText'
import { drawLogo, LOGO_RATIO } from './pdfLogo'

const MARGIN = 48
/** Nothing but the page footer is drawn below this distance from the bottom edge. */
const FOOTER_H = 52

// The app's palette, for paper: always these, whatever theme the app shows.
// The day bands take their colours from colors.ts dayColor.
const GREEN: Rgb = [20, 83, 45] // #14532d
const GREEN_PALE: Rgb = [230, 240, 232] // #e6f0e8
const CREAM: Rgb = [250, 246, 238] // #faf6ee
const ACCENT: Rgb = [180, 83, 9] // #b45309
const TEXT: Rgb = [28, 38, 32] // #1c2620
const MUTED: Rgb = [92, 102, 95] // #5c665f
const BORDER: Rgb = [230, 223, 209] // #e6dfd1

/** Where US Letter is the everyday paper size. Everywhere else it is A4. */
const LETTER_REGIONS = new Set([
  'US', 'CA', 'MX', 'PH', 'PR', 'CL', 'CO', 'CR', 'DO', 'GT', 'HN', 'NI', 'PA', 'SV', 'VE',
])

/** The paper size for a locale, such as "en-US" (Letter) or "de-DE" (A4). */
export function paperFor(locale: string | undefined): 'letter' | 'a4' {
  try {
    const region = locale ? new Intl.Locale(locale).maximize().region : undefined
    return region && !LETTER_REGIONS.has(region) ? 'a4' : 'letter'
  } catch {
    return 'letter'
  }
}

/**
 * The first line of `text` that fits in `width` at the current font, with an
 * ellipsis when the rest had to go. Long titles and report names used to run
 * straight on into the amount or the page label beside them.
 */
function fitLine(doc: jsPDF, text: string, width: number): string {
  const lines = doc.splitTextToSize(text, width) as string[]
  if (lines.length <= 1) return lines[0] ?? ''
  let first = lines[0]
  while (first.length > 1 && doc.getTextWidth(`${first}…`) > width) first = first.slice(0, -1)
  return `${first.trimEnd()}…`
}

/** A date in the person's own style, or yyyy-mm-dd when the font lacks a letter of it ("2026年12月14日"). */
function formatDate(iso: string): string {
  const local = formatLocalDate(iso)
  return pdfCanDraw(local) ? local : iso
}

/** A total in several currencies, broken between them into lines that fit `width`. */
function totalLinesFor(doc: jsPDF, text: string, width: number): string[] {
  const lines: string[] = []
  for (const part of text.split(' + ')) {
    const last = lines[lines.length - 1]
    if (last !== undefined && doc.getTextWidth(`${last} + ${part} +`) <= width) lines[lines.length - 1] = `${last} + ${part}`
    else lines.push(part)
  }
  return lines.map((line, i) => (i < lines.length - 1 ? `${line} +` : line))
}

/** Draw `text` right-aligned at `x`, in smaller type if it would be wider than `width`. */
function drawFigure(doc: jsPDF, text: string, x: number, y: number, width: number): void {
  const size = doc.getFontSize()
  const drawn = doc.getTextWidth(text)
  if (drawn > width) doc.setFontSize(Math.max(5, (size * width) / drawn))
  doc.text(text, x, y, { align: 'right' })
  doc.setFontSize(size)
}

/** A "no receipt" glyph — a crossed-out circle, drawn with jsPDF's vector
 * primitives rather than a raster asset so it stays crisp at any size. */
function drawNoReceiptIcon(doc: jsPDF, cx: number, cy: number, radius: number): void {
  doc.setDrawColor(...MUTED)
  doc.setLineWidth(Math.max(0.75, radius * 0.14))
  doc.circle(cx, cy, radius, 'S')
  const d = radius * Math.SQRT1_2
  doc.line(cx - d, cy + d, cx + d, cy - d)
}

/**
 * Build the report PDF: a summary with every expense and the totals, followed
 * by one full page per receipt image with its details below. Each expense has
 * the same number in the summary and on its receipt page.
 */
export async function exportReportPdf(report: Report, expenses: Expense[]): Promise<boolean> {
  // Loaded on demand, like pdfReceipt.ts's PDF.js — jsPDF is sizeable and its
  // plugin-registration architecture means it doesn't tree-shake, so a static
  // import would ship it to every app launch even for someone who never
  // exports a PDF that session.
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ unit: 'pt', format: paperFor(globalThis.navigator?.language) })
  const PAGE_W = doc.internal.pageSize.getWidth()
  const PAGE_H = doc.internal.pageSize.getHeight()
  const RIGHT = PAGE_W - MARGIN
  const CONTENT_W = RIGHT - MARGIN
  // Every string drawn or measured below goes through pdfSafeText first. It
  // is done here, at the two entry points, rather than at each call, so that
  // a line added later cannot forget it (see pdfText.ts for what goes wrong).
  const drawText = doc.text.bind(doc) as (...args: unknown[]) => jsPDF
  const safe = (t: unknown): unknown =>
    typeof t === 'string' ? pdfSafeText(t) : Array.isArray(t) ? t.map(safe) : t
  ;(doc as { text: unknown }).text = (text: unknown, ...rest: unknown[]) => drawText(safe(text), ...rest)
  const splitText = doc.splitTextToSize.bind(doc) as (...args: unknown[]) => unknown
  ;(doc as { splitTextToSize: unknown }).splitTextToSize = (text: unknown, ...rest: unknown[]) =>
    splitText(safe(text), ...rest)
  // Measured as it will be drawn: "₹1,234.56" is drawn as the wider
  // "INR 1,234.56", and a title fitted against the narrower one overlapped it.
  const textWidth = doc.getTextWidth.bind(doc) as (text: string) => number
  ;(doc as { getTextWidth: unknown }).getTextWidth = (text: string) => textWidth(pdfSafeText(text))
  const setType = (style: 'normal' | 'bold', size: number, color: Rgb) => {
    doc.setFont('helvetica', style)
    doc.setFontSize(size)
    doc.setTextColor(...color)
  }
  const totals = reportTotals(report, expenses)
  const hasPersonal = totals.personal !== null
  const hasForeign = totals.hasForeign

  // ---------- Summary page ----------
  doc.setFillColor(...GREEN)
  doc.rect(0, 0, PAGE_W, 6, 'F')
  const logoH = 26
  drawLogo(doc, RIGHT - logoH * LOGO_RATIO, 26, logoH, GREEN, ACCENT)

  setType('bold', 10, GREEN)
  doc.text('Expense Report', MARGIN, 44)
  setType('bold', 21, TEXT)
  doc.text(fitLine(doc, report.name, CONTENT_W), MARGIN, 78)
  const range = tripRange(report, expenses)
  if (range.start) {
    setType('normal', 11, MUTED)
    doc.text(
      range.end === range.start ? formatDate(range.start) : `${formatDate(range.start)} to ${formatDate(range.end)}`,
      MARGIN,
      96,
    )
  }

  // Who and what it is for on the left, the figure to approve on the right.
  // The report's own project number wins over the profile default when set.
  const facts = [
    ...profileSummaryLines(getProfile(), report.projectNumber).map((line): [string, string] => {
      const at = line.indexOf(': ')
      return [line.slice(0, at), line.slice(at + 2)]
    }),
    ['Expenses', String(expenses.length)] as [string, string],
    [
      'Prepared',
      formatDate(isoDateOf(Date.now())),
    ] as [string, string],
  ]
  const factRows = Math.ceil(facts.length / 2)
  const boxTop = 114
  // One line per currency when they do not fit side by side at a size that
  // still reads as the headline.
  const totalW = 176
  setType('bold', 20, GREEN)
  const headline = doc.getTextWidth(totals.business) <= totalW * 1.4 ? [totals.business] : totals.business.split(' + ')
  const boxH = Math.max(66, factRows * 28 + 14, 40 + headline.length * 16)
  doc.setFillColor(...CREAM)
  doc.roundedRect(MARGIN, boxTop, CONTENT_W, boxH, 6, 6, 'F')
  const factW = (CONTENT_W - totalW - 36) / 2
  facts.forEach(([label, value], i) => {
    const x = MARGIN + 14 + (i % 2) * factW
    const top = boxTop + 19 + Math.floor(i / 2) * 28
    setType('normal', 7.5, MUTED)
    doc.text(label, x, top)
    setType('bold', 9.5, TEXT)
    doc.text(fitLine(doc, value, factW - 10), x, top + 12)
  })
  setType('normal', 8.5, MUTED)
  doc.text('Business total', RIGHT - 14, boxTop + 24, { align: 'right' })
  setType('bold', 20, GREEN)
  if (headline.length === 1) drawFigure(doc, headline[0], RIGHT - 14, boxTop + 47, totalW)
  else {
    doc.setFontSize(12)
    headline.forEach((line, i) => drawFigure(doc, line, RIGHT - 14, boxTop + 42 + i * 16, totalW))
  }

  // The exported PDF is read by someone the app never meets — an expense
  // approver, a bookkeeper, an auditor — who never opened Fareleaf
  // and never accepted its terms. Every figure on this page was either typed
  // by the user or read off a photograph by OCR, and nothing checks either
  // against the receipt. This line is the only place that reaches that
  // reader, which is why it sits on the summary page and not in a settings
  // screen. Kept directly under the header so it is read with it rather than
  // found later.
  const ACCURACY_NOTE =
    'Amounts and dates are user-entered or machine-extracted from receipt images and are not independently verified. Check against the original receipts.'
  setType('normal', 7.5, MUTED)
  const accuracyLines = doc.splitTextToSize(ACCURACY_NOTE, CONTENT_W) as string[]
  const accuracyTop = boxTop + boxH + 16
  doc.text(accuracyLines, MARGIN, accuracyTop)
  let y = accuracyTop + (accuracyLines.length - 1) * 9 + 26

  // Table. The Personal and USD columns are there only when the report has
  // something to put in them.
  const FIGURE_W = 70
  const amountX = RIGHT - 8 - (hasForeign ? FIGURE_W : 0)
  const personalX = amountX - FIGURE_W
  const categoryX = amountX - (hasPersonal ? FIGURE_W : 0) - FIGURE_W - 62
  const cols = { number: MARGIN + 8, date: MARGIN + 28, title: MARGIN + 94, category: categoryX }
  const titleW = categoryX - cols.title - 8
  const drawTableHeader = () => {
    // Pale, so that the day bands below it are what stands out.
    doc.setFillColor(...GREEN_PALE)
    doc.rect(MARGIN, y - 14, CONTENT_W, 22, 'F')
    setType('bold', 8, GREEN)
    doc.text('#', cols.number, y)
    doc.text('DATE', cols.date, y)
    doc.text('EXPENSE', cols.title, y)
    doc.text('CATEGORY', cols.category, y)
    if (hasPersonal) doc.text('PERSONAL', personalX, y, { align: 'right' })
    doc.text('AMOUNT', amountX, y, { align: 'right' })
    if (hasForeign) doc.text('IN USD', RIGHT - 8, y, { align: 'right' })
    y += 24
  }
  drawTableHeader()

  const dayNumberByDate = dayNumbersByDate(expenses, report.startDate)
  expenses.forEach((e, i) => {
    const opensGroup = i === 0 || e.date !== expenses[i - 1].date
    // What the row says under its title: who was paid, and a missing receipt.
    const title = e.title || e.merchant || 'Untitled expense'
    const under = [e.merchant && e.merchant !== title ? e.merchant : '', e.imageId ? '' : 'No receipt']
      .filter(Boolean)
      .join(' · ')
    const rowH = under ? 28 : 20

    if (y + (opensGroup ? 24 : 0) + rowH > PAGE_H - FOOTER_H) {
      doc.addPage()
      y = MARGIN + 14
      drawTableHeader()
    }

    if (opensGroup) {
      const dayNumber = dayNumberByDate.get(e.date)
      // Each day has its own colour, the same one it has in the app.
      const band = dayNumber === undefined ? MUTED : dayColor(dayNumber)
      const onBand = contrastText(band)
      doc.setFillColor(...band)
      doc.rect(MARGIN, y - 14, CONTENT_W, 20, 'F')
      setType('bold', 8.5, onBand)
      if (dayNumber === undefined) {
        doc.text('NO DATE', cols.number, y)
      } else {
        doc.text(dayLabel(dayNumber).toUpperCase(), cols.number, y)
        doc.text(formatDate(e.date), cols.title, y)
        const food = reportFoodBalance(report, expenses, e.date)
        if (food) {
          setType(food.over ? 'bold' : 'normal', 8, onBand)
          doc.text(formatFoodBalance(food), RIGHT - 8, y, { align: 'right' })
        }
      }
      y += 24
    } else {
      doc.setDrawColor(...BORDER)
      doc.setLineWidth(0.5)
      doc.line(MARGIN, y - 13, RIGHT, y - 13)
    }

    setType('normal', 9, MUTED)
    doc.text(String(i + 1), cols.number, y)
    doc.text(formatDate(e.date), cols.date, y)
    doc.text(fitLine(doc, e.category, 60), cols.category, y)
    if (hasPersonal) {
      drawFigure(doc, personalPortion(e) ? formatMoney(personalPortion(e), e.currency) : '—', personalX, y, FIGURE_W - 6)
    }
    setType(hasForeign ? 'normal' : 'bold', 9, TEXT)
    drawFigure(doc, formatMoney(e.amount, e.currency), amountX, y, FIGURE_W - 6)
    if (hasForeign) {
      const usd = expenseUsd(e, report)
      setType(usd ? 'bold' : 'normal', 9, usd ? TEXT : ACCENT)
      drawFigure(doc, usd ?? 'No rate', RIGHT - 8, y, FIGURE_W - 6)
    }
    setType('bold', 9, TEXT)
    doc.text(fitLine(doc, title, titleW), cols.title, y)
    if (under) {
      setType('normal', 7.5, e.imageId ? MUTED : ACCENT)
      doc.text(fitLine(doc, under, titleW), cols.title, y + 10)
    }
    y += rowH
  })

  // Totals: what was spent, less the employee's own charges.
  const totalLines: [string, string][] = []
  if (hasForeign || hasPersonal) totalLines.push(['Total spent', totals.spent])
  if (totals.spentUsd) totalLines.push(['Total spent in US dollars', totals.spentUsd])
  if (totals.personal) totalLines.push(['Less personal charges, paid by the employee', totals.personal])
  setType('normal', 7.5, MUTED)
  const notes: string[] = []
  const addNote = (note: string) => notes.push(...(doc.splitTextToSize(note, CONTENT_W - 28) as string[]))
  if (totals.partialUsd) {
    addNote(`In US dollars without ${totals.leftOut.join(', ')}: ${totals.partialUsd}`)
  }
  if (totals.missingRates.length > 0) {
    addNote(`No exchange rate set for ${totals.missingRates.join(', ')}, so the total is given in each currency.`)
  }
  if (totals.rates.length > 0) {
    addNote(`Exchange rates entered by the employee: ${totals.rates.join(', ')}`)
  }
  // The number each has in the table, so an approver knows which to look for on
  // the card statement and which went by a rate.
  const chargedRows = expenses.flatMap((e, i) => (cardCharge(e) !== null ? [String(i + 1)] : []))
  if (chargedRows.length > 0) {
    addNote(
      `US dollar amount charged to the card, entered by the employee: expense${chargedRows.length === 1 ? '' : 's'} ${chargedRows.join(', ')}`,
    )
  }
  // A total in many currencies takes as many lines as it needs. Shrunk to one,
  // it ran over its own label and off the edge of the page.
  setType('normal', 9.5, TEXT)
  const wrappedTotals = totalLines.map(([label, value]) => ({ label, lines: totalLinesFor(doc, value, CONTENT_W - 240) }))
  setType('bold', 13, GREEN)
  const businessLines = totalLinesFor(doc, totals.business, CONTENT_W - 140)
  const totalsH =
    44 +
    wrappedTotals.reduce((h, { lines }) => h + 17 + (lines.length - 1) * 12, 0) +
    (businessLines.length - 1) * 16 +
    notes.length * 11
  if (y + totalsH > PAGE_H - FOOTER_H) {
    doc.addPage()
    y = MARGIN + 14
  }
  y -= 4
  doc.setFillColor(...CREAM)
  doc.roundedRect(MARGIN, y, CONTENT_W, totalsH, 6, 6, 'F')
  y += 20
  for (const { label, lines } of wrappedTotals) {
    setType('normal', 9.5, MUTED)
    doc.text(label, MARGIN + 14, y)
    setType('normal', 9.5, TEXT)
    lines.forEach((line, i) => drawFigure(doc, line, RIGHT - 8, y + i * 12, CONTENT_W - 240))
    y += 17 + (lines.length - 1) * 12
  }
  if (totalLines.length > 0) {
    doc.setDrawColor(...GREEN)
    doc.setLineWidth(1)
    doc.line(MARGIN + 14, y - 10, RIGHT - 8, y - 10)
  }
  y += 7
  setType('bold', 13, GREEN)
  doc.text('Business total', MARGIN + 14, y)
  businessLines.forEach((line, i) => drawFigure(doc, line, RIGHT - 8, y + i * 16, CONTENT_W - 140))
  y += 14 + (businessLines.length - 1) * 16
  setType('normal', 7.5, MUTED)
  for (const note of notes) {
    doc.text(note, MARGIN + 14, y)
    y += 11
  }

  // ---------- One PDF page per receipt page ----------
  // A photographed receipt is one image; an uploaded multi-page PDF receipt
  // is several (imageId is page 1, extraImageIds the rest) — each becomes
  // its own full page here, in receipt order, so nothing is cropped or
  // merged into a page too small to hold it.
  for (const [index, expense] of expenses.entries()) {
    const pageImageIds = [expense.imageId, ...(expense.extraImageIds ?? [])].filter((id): id is string => !!id)
    const totalPages = Math.max(pageImageIds.length, 1)
    const title = expense.title || expense.merchant || 'Untitled expense'

    for (let p = 0; p < totalPages; p++) {
      doc.addPage()
      const isLastPage = p === totalPages - 1

      // Header strip: the day it belongs to, and its number in the summary.
      const dayNumber = expense.date ? dayNumberByDate.get(expense.date) : undefined
      const band = dayNumber === undefined ? MUTED : dayColor(dayNumber)
      doc.setFillColor(...band)
      doc.rect(0, 0, PAGE_W, 28, 'F')
      setType('bold', 9, contrastText(band))
      doc.text(
        dayNumber === undefined ? 'NO DATE' : `${dayLabel(dayNumber).toUpperCase()}  ·  ${formatDate(expense.date)}`,
        MARGIN,
        18,
      )
      doc.setFont('helvetica', 'normal')
      doc.text(
        `Expense ${index + 1} of ${expenses.length}${totalPages > 1 ? `  ·  page ${p + 1} of ${totalPages}` : ''}`,
        RIGHT,
        18,
        { align: 'right' },
      )

      // Receipt image, as large as fits above the details block. Only the
      // last page of a multi-page receipt carries the details block below
      // it, so every other page gets the full page height for the image.
      const detailsTop = isLastPage ? PAGE_H - 160 : PAGE_H - FOOTER_H + 16
      const imgArea = { x: MARGIN, y: 46, w: CONTENT_W, h: detailsTop - 46 - 16 }
      const stored = pageImageIds[p] ? await getImage(pageImageIds[p]) : undefined
      // A photo the browser can no longer read gets a page that says so. It
      // used to fail the whole export, and every other receipt with it.
      const picture = stored
        ? await blobToDataURL(stored.blob)
            .then(async (dataUrl) => ({ dataUrl, dim: await imageDimensions(dataUrl) }))
            .catch(() => null)
        : null
      if (picture) {
        const { dataUrl, dim } = picture
        // Scale to fit entirely within the available area — never crop —
        // shrinking the larger dimension down as needed so tall receipts
        // and wide ones both stay fully visible.
        const scale = Math.min(imgArea.w / dim.width, imgArea.h / dim.height)
        const w = dim.width * scale
        const h = dim.height * scale
        doc.addImage(dataUrl, 'JPEG', imgArea.x + (imgArea.w - w) / 2, imgArea.y + (imgArea.h - h) / 2, w, h)
      } else {
        const centerX = PAGE_W / 2
        const centerY = imgArea.y + imgArea.h / 2 - 24
        drawNoReceiptIcon(doc, centerX, centerY, 36)
        setType('normal', 12, MUTED)
        doc.text(stored ? "This receipt's photo could not be read" : 'No receipt image', centerX, centerY + 56, { align: 'center' })
      }

      if (!isLastPage) continue

      // Details block
      doc.setDrawColor(...GREEN)
      doc.setLineWidth(1)
      doc.line(MARGIN, detailsTop, RIGHT, detailsTop)

      let dy = detailsTop + 24
      const amountText = formatMoney(expense.amount, expense.currency)
      setType('bold', 14, TEXT)
      const amountWidth = doc.getTextWidth(amountText)
      doc.text(fitLine(doc, title, CONTENT_W - amountWidth - 16), MARGIN, dy)
      setType('bold', 14, GREEN)
      doc.text(amountText, RIGHT, dy, { align: 'right' })

      dy += 18
      setType('normal', 9.5, MUTED)
      const isForeign = currencyOf(expense.currency) !== 'USD'
      const aside = [
        isForeign
          ? cardCharge(expense) !== null
            ? `${expenseUsd(expense, report)} charged to card`
            : (expenseUsd(expense, report) ?? 'No exchange rate')
          : null,
        personalPortion(expense) ? `${formatMoney(personalPortion(expense), expense.currency)} personal` : null,
      ]
        .filter(Boolean)
        .join('  ·  ')
      if (aside) doc.text(aside, RIGHT, dy, { align: 'right' })
      const parts = [expense.merchant !== title ? expense.merchant : null, formatDate(expense.date), expense.category]
      doc.text(
        fitLine(doc, parts.filter(Boolean).join('  ·  '), CONTENT_W - doc.getTextWidth(aside) - 16),
        MARGIN,
        dy,
      )

      if (expense.notes) {
        dy += 17
        setType('normal', 9.5, TEXT)
        // As many lines as fit above the footer, not a fixed three, and an
        // ellipsis when some still had to be left off.
        const noteLines = doc.splitTextToSize(expense.notes, CONTENT_W) as string[]
        const room = Math.max(1, Math.floor((PAGE_H - FOOTER_H - dy) / 12) + 1)
        const shown = noteLines.slice(0, room)
        if (noteLines.length > room) shown[room - 1] = `${shown[room - 1].trimEnd()}…`
        doc.text(shown, MARGIN, dy)
      }
    }
  }

  // ---------- Footer, once the number of pages is known ----------
  const pageCount = doc.getNumberOfPages()
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page)
    setType('normal', 7.5, MUTED)
    const pageLabel = `Page ${page} of ${pageCount}`
    doc.text(fitLine(doc, `${report.name}  ·  Prepared with Fareleaf, fareleaf.com`, CONTENT_W - 80), MARGIN, PAGE_H - 24)
    doc.text(pageLabel, RIGHT, PAGE_H - 24, { align: 'right' })
  }

  const safeName = safeFileName(report.name, 'expense_report')
  // Go through the same hardened share/download path CSV export uses, rather
  // than jsPDF's own doc.save() — that call is fire-and-forget internally, so
  // a blocked/failed download wouldn't reject and this export would look like
  // it succeeded when nothing was saved.
  const blob = doc.output('blob')
  const file = new File([blob], `${safeName}.pdf`, { type: 'application/pdf' })
  // True once the browser took the file; false when the share sheet was closed.
  return shareOrDownloadFile(file, `${report.name} — PDF export`)
}
