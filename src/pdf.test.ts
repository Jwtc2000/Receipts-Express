// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Expense, Report } from './types'
import { sortExpensesByDate } from './types'
import { SAMPLE_EXPENSES, SAMPLE_REPORT } from './test/sampleReport'

// A minimal but structurally valid JPEG (287 bytes, real SOI/APP0/SOF
// markers) — jsPDF's addImage() parses real JPEG bytes to build the PDF
// image object even when width/height are supplied explicitly, so an
// arbitrary string isn't enough here.
const TINY_JPEG_B64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k='

vi.mock('./db', () => ({ getImage: vi.fn() }))
vi.mock('./image', () => ({ blobToDataURL: vi.fn(), imageDimensions: vi.fn() }))
vi.mock('./share', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./share')>()),
  shareOrDownloadFile: vi.fn().mockResolvedValue(true),
}))

function makeExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 'e1',
    reportId: 'r1',
    position: 0,
    title: 'Lunch',
    merchant: 'Cafe',
    amount: 12.5,
    currency: 'USD',
    date: '2026-07-18',
    category: 'Meals',
    notes: '',
    createdAt: 1,
    ...overrides,
  }
}

function makeReport(overrides: Partial<Report> = {}): Report {
  return { id: 'r1', name: 'Trip', createdAt: 1, ...overrides }
}

/**
 * jsPDF's default output isn't stream-compressed, so page objects are
 * plain readable text in the file — `/Type /Page` marks each page, and
 * `/Type /Pages` (the one parent tree node) is the only false-positive
 * substring match to subtract back out.
 */
async function countPdfPages(file: File): Promise<number> {
  const text = await file.text()
  const pageMatches = text.match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0
  return pageMatches
}

/**
 * jsPDF's default output isn't stream-compressed, so a `doc.text(...)` call
 * shows up as readable ASCII in the content stream (with `(`/`)` escaped to
 * `\(`/`\)` per PDF string syntax) — good enough to assert a line is present
 * without needing a real PDF text-extraction library.
 */
async function pdfText(file: File): Promise<string> {
  return file.text()
}

/**
 * Just the text drawn on the summary page, in draw order, joined with single
 * spaces.
 *
 * Each page gets its own uncompressed content stream, and the summary page is
 * found by the title it draws rather than by stream index, since an embedded
 * receipt image adds streams of its own. Within the page, a long line is
 * wrapped by `doc.splitTextToSize()` before it is drawn, so it arrives as
 * several separate PDF strings and no assertion on a whole sentence can match
 * the raw output. Word wrapping drops the space it breaks on, so re-joining
 * the strings with one space puts the sentence back together exactly. PDF
 * string syntax escapes `(`, `)` and `\`; none of the text asserted below
 * contains any of them.
 */
async function summaryPageProse(file: File): Promise<string> {
  const raw = await file.text()
  const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)endstream/g)].map((m) => m[1])
  const summary = streams.find((s) => s.includes('(Expense Report)'))
  if (summary === undefined) throw new Error('no summary page found in the exported PDF')
  return [...summary.matchAll(/\(((?:\\.|[^()\\])*)\)/g)]
    .map((m) => m[1])
    .join(' ')
    .replace(/\s+/g, ' ')
}

/**
 * Every string drawn on the summary page, in draw order. Decoded as
 * Windows-1252, the encoding jsPDF's built-in fonts write: read as UTF-8, as
 * `file.text()` does, "€", "£" and "·" all come out as the same replacement
 * character, and a pinned figure could not tell them apart.
 */
async function summaryPageStrings(file: File): Promise<string[]> {
  const raw = new TextDecoder('windows-1252').decode(await file.arrayBuffer())
  const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)endstream/g)].map((m) => m[1])
  const summary = streams.find((s) => s.includes('(Expense Report)'))
  if (summary === undefined) throw new Error('no summary page found in the exported PDF')
  return [...summary.matchAll(/\(((?:\\.|[^()\\])*)\)/g)].map((m) => m[1].replace(/\\(.)/g, '$1'))
}

/** Export a report, and return the strings on its summary page. */
async function summaryOf(report: Report, expenses: Expense[]): Promise<string[]> {
  const { exportReportPdf } = await import('./pdf')
  const { shareOrDownloadFile } = await import('./share')
  await exportReportPdf(report, expenses)
  return summaryPageStrings((shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.lastCall![0] as File)
}

beforeEach(() => {
  // jsdom doesn't implement these, and jsPDF elsewhere calls `new URL(...)`
  // internally — replacing the whole URL global (rather than patching just
  // these two static methods) would break that constructor use.
  URL.createObjectURL = vi.fn(() => 'blob:mock-url')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  // @ts-expect-error -- removing the jsdom-absent methods we added above
  delete URL.createObjectURL
  // @ts-expect-error -- same
  delete URL.revokeObjectURL
  vi.clearAllMocks()
})

describe('exportReportPdf', () => {
  // The figures one report prints, pinned exactly; reportNumbers.test.ts pins
  // the same report's figures on screen and in the CSV. A change that moves
  // any of them changes what someone files, so it has to be meant: update the
  // lines here in the same pull request, and say what changed in CHANGELOG.md.
  it('prints these lines on the summary page of the sample report', async () => {
    const { exportReportPdf } = await import('./pdf')
    const { shareOrDownloadFile } = await import('./share')

    await exportReportPdf(SAMPLE_REPORT, sortExpensesByDate(SAMPLE_EXPENSES))

    const file = (shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.calls[0][0] as File
    const strings = await summaryPageStrings(file)
    // From the table's headings on: above them are the report's name, the
    // date it was generated and the accuracy note.
    expect(strings.slice(strings.indexOf('#'))).toEqual([
      '#', 'DATE', 'EXPENSE', 'CATEGORY', 'PERSONAL', 'AMOUNT', 'IN USD',
      'PRE-TRIP', 'Sep 12, 2026', 'Food $0.00 used · $50.00 left',
      '1', 'Sep 12, 2026', 'Travel', '—', '$412.30', '$412.30', 'Flight', 'Example Air · No receipt',
      'DAY 1', 'Sep 14, 2026', 'Food $51.25 used · $1.25 over',
      '2', 'Sep 14, 2026', 'Meals', '$3.40', '$18.40', '$18.40', 'Breakfast', 'Example Cafe · No receipt',
      '3', 'Sep 14, 2026', 'Meals', '—', '$36.25', '$36.25', 'Dinner', 'Sample Grill · No receipt',
      'DAY 2', 'Sep 15, 2026', 'Food €22.00 used · €28.00 left',
      '4', 'Sep 15, 2026', 'Meals', '—', '€22.00', '$24.20', 'Lunch', 'Example Brasserie · No receipt',
      '5', 'Sep 15, 2026', 'Lodging', '€20.00', '€189.00', '$207.90', 'Hotel', 'Sample Hotel · No receipt',
      'DAY 3', 'Sep 16, 2026', 'Food not totalled · meals in more than one currency',
      '6', 'Sep 16, 2026', 'Meals', '—', '£4.50', 'No rate', 'Coffee', 'Example Roasters · No receipt',
      '7', 'Sep 16, 2026', 'Meals', '—', '$5.02', '$5.02', 'Lunch', 'Sample Deli · No receipt',
      'NO DATE',
      '8', '—', 'Supplies', '—', '$12.99', '$12.99', 'Travel adapter', 'Example Store · No receipt',
      'Total spent', '$484.96 + €211.00 + £4.50',
      'Less personal charges, paid by the employee', '$3.40 + €20.00',
      'Business total', '$481.56 + €191.00 + £4.50',
      'In US dollars without GBP: $691.66',
      'No exchange rate set for GBP, so the total is given in each currency.',
      'Exchange rates entered by the employee: 1 EUR = 1.1 USD',
      'Sample regional visit · Prepared with Fareleaf, fareleaf.com', 'Page 1 of 9',
    ])
  })

  it('shortens a title too long to fit beside the amount instead of running into it', async () => {
    const { exportReportPdf } = await import('./pdf')
    const { shareOrDownloadFile } = await import('./share')
    const long =
      'Team dinner with the regional sales group after the quarterly planning offsite, including the client visit and the late train home'
    await exportReportPdf(makeReport(), [makeExpense({ imageId: undefined, title: long, amount: 1234.56 })])
    const calls = (shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.calls
    const text = await pdfText(calls[calls.length - 1][0] as File)
    // Too long for any line it is drawn on, so nowhere does it appear whole,
    // but its start is still drawn: it is shortened, not left out.
    expect(text).not.toContain(`(${long})`)
    // The receipt-page draws: a longer start of the title, then the
    // ellipsis (one Windows-1252 byte, which reads back as U+FFFD here).
    const shortened = [...text.matchAll(/\((Team dinner with the regional sales group[^)]*)\)/g)].map((m) => m[1])
    expect(shortened.length).toBeGreaterThan(0)
    for (const line of shortened) expect(line.endsWith('\ufffd')).toBe(true)
  })

  // The built-in font encodes Windows-1252 only. Anything else used to go
  // into the page as raw UTF-16: a NUL byte before every later character.
  it('draws a rupee amount and a non-Latin title without corrupting the page', async () => {
    const { exportReportPdf } = await import('./pdf')
    const { shareOrDownloadFile } = await import('./share')

    await exportReportPdf(makeReport({ name: '東京 trip' }), [
      makeExpense({ imageId: undefined, currency: 'INR', amount: 1234.5, title: 'Обед' }),
    ])

    const calls = (shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.calls
    // Pictures of text are compressed, so any byte can turn up in those.
    const text = (await pdfText(calls[calls.length - 1][0] as File)).replace(
      /\/Subtype \/Image[\s\S]*?endstream/g,
      '',
    )
    expect(text).not.toContain('\u0000')
    expect(text).toMatch(/INR\s*1,234\.50/)
  })

  describe('a line the built-in font cannot draw', () => {
    const title = '東京 lunch'
    /** The words a viewer finds behind the pictures in a file. */
    const actualTexts = (raw: string) =>
      [...raw.matchAll(/ActualText <feff([0-9a-f]+)>/g)].map(([, hex]) =>
        String.fromCharCode(...hex.match(/.{4}/g)!.map((unit) => parseInt(unit, 16))),
      )
    const exported = async (expense: Expense) => {
      const { exportReportPdf } = await import('./pdf')
      const { shareOrDownloadFile } = await import('./share')
      await exportReportPdf(makeReport(), [expense])
      return pdfText((shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.lastCall![0] as File)
    }
    const withCanvas = (context: unknown) =>
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as null)
    const fakeContext = () => ({
      canvas: { width: 0, height: 0 },
      fillStyle: '#000000',
      measureText: (text: string) => ({
        width: text.length * 20,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: text.length * 20,
        actualBoundingBoxAscent: 30,
        actualBoundingBoxDescent: 8,
      }),
      fillText: vi.fn(),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(9) }),
    })
    afterEach(() => vi.restoreAllMocks())

    it('is drawn by the browser, and can still be searched and copied', async () => {
      const context = fakeContext()
      withCanvas(context)
      const raw = await exported(makeExpense({ imageId: undefined, title }))
      expect(actualTexts(raw)).toEqual([title, title])
      expect(context.fillText).toHaveBeenCalledWith(title, expect.any(Number), expect.any(Number))
      expect(raw).toContain('/Subtype /Image')
      // The merchant beside it is still ordinary text.
      expect(raw).toContain('(Cafe')
    })

    it('has a "?" for each such character when there is no canvas', async () => {
      withCanvas(null)
      const raw = await exported(makeExpense({ imageId: undefined, title }))
      expect(raw).toContain('(?? lunch)')
      expect(raw).not.toContain('ActualText')
    })

    it('puts no picture in a report in ordinary Latin text', async () => {
      const context = fakeContext()
      withCanvas(context)
      const raw = await exported(makeExpense({ imageId: undefined, title: 'Déjeuner — Łódź?', currency: 'INR' }))
      expect(context.fillText).not.toHaveBeenCalled()
      expect(raw).not.toContain('/Subtype /Image')
    })
  })

  it('produces one summary page plus one receipt page for a single no-image expense', async () => {
    const { exportReportPdf } = await import('./pdf')
    const { shareOrDownloadFile } = await import('./share')

    await exportReportPdf(makeReport(), [makeExpense({ imageId: undefined })])

    const file = (shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.calls[0][0] as File
    expect(await countPdfPages(file)).toBe(2)
  })

  it('embeds a receipt image via the mocked db/image path, without touching real canvas decoding', async () => {
    const { getImage } = await import('./db')
    const { blobToDataURL, imageDimensions } = await import('./image')
    ;(getImage as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'img1', blob: new Blob(['x']) })
    ;(blobToDataURL as ReturnType<typeof vi.fn>).mockResolvedValue(`data:image/jpeg;base64,${TINY_JPEG_B64}`)
    ;(imageDimensions as ReturnType<typeof vi.fn>).mockResolvedValue({ width: 800, height: 600 })

    const { exportReportPdf } = await import('./pdf')
    const { shareOrDownloadFile } = await import('./share')

    await exportReportPdf(makeReport(), [makeExpense({ imageId: 'img1' })])

    expect(getImage).toHaveBeenCalledWith('img1')
    const file = (shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.calls[0][0] as File
    expect(await countPdfPages(file)).toBe(2)
  })

  // One photo the browser had lost used to fail the export of every report it was in.
  it('gives a receipt whose photo cannot be read a page that says so', async () => {
    const { getImage } = await import('./db')
    const { blobToDataURL } = await import('./image')
    ;(getImage as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ id: 'img1', blob: new Blob(['x']) })
    ;(blobToDataURL as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('NotReadableError'))
    const { exportReportPdf } = await import('./pdf')
    const { shareOrDownloadFile } = await import('./share')
    await exportReportPdf(makeReport(), [makeExpense({ imageId: 'img1' })])
    const [file] = vi.mocked(shareOrDownloadFile).mock.lastCall!
    expect(await pdfText(file)).toContain('photo could not be read')
  })

  it('gives a multi-page receipt one PDF page per source page (the untested v1.10.0 mapping loop)', async () => {
    const { getImage } = await import('./db')
    const { blobToDataURL, imageDimensions } = await import('./image')
    ;(getImage as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'img', blob: new Blob(['x']) })
    ;(blobToDataURL as ReturnType<typeof vi.fn>).mockResolvedValue(`data:image/jpeg;base64,${TINY_JPEG_B64}`)
    ;(imageDimensions as ReturnType<typeof vi.fn>).mockResolvedValue({ width: 800, height: 600 })

    const { exportReportPdf } = await import('./pdf')
    const { shareOrDownloadFile } = await import('./share')

    // 1 expense, 3 receipt pages (imageId + two extraImageIds) -> summary
    // page + 3 receipt pages = 4 total.
    await exportReportPdf(
      makeReport(),
      [makeExpense({ imageId: 'img-1', extraImageIds: ['img-2', 'img-3'] })],
    )

    expect(getImage).toHaveBeenCalledTimes(3)
    const file = (shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.calls[0][0] as File
    expect(await countPdfPages(file)).toBe(4)
  })

  it('gives every expense its own receipt page(s), mixing image and no-image expenses', async () => {
    const { getImage } = await import('./db')
    const { blobToDataURL, imageDimensions } = await import('./image')
    ;(getImage as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'img', blob: new Blob(['x']) })
    ;(blobToDataURL as ReturnType<typeof vi.fn>).mockResolvedValue(`data:image/jpeg;base64,${TINY_JPEG_B64}`)
    ;(imageDimensions as ReturnType<typeof vi.fn>).mockResolvedValue({ width: 800, height: 600 })

    const { exportReportPdf } = await import('./pdf')
    const { shareOrDownloadFile } = await import('./share')

    // summary (1) + no-image expense (1) + imaged expense (1) = 3.
    await exportReportPdf(makeReport(), [
      makeExpense({ id: 'e1', imageId: undefined }),
      makeExpense({ id: 'e2', imageId: 'img-1' }),
    ])

    const file = (shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.calls[0][0] as File
    expect(await countPdfPages(file)).toBe(3)
  })

  // The exported PDF is the only thing this product says to someone who never
  // opened it: an approver, a bookkeeper, an auditor. They never saw the
  // Terms, never saw the first-run gate, and never agreed to anything — so
  // every disclaimer the app relies on reaches them through this one line or
  // not at all, and a page of typed and OCR-read figures laid out like a
  // record package otherwise reads as verified. Pinned word for word, and
  // pinned to the summary page specifically, so it cannot be shortened,
  // softened, or quietly moved somewhere the reader will not look.
  const ACCURACY_NOTE =
    'Amounts and dates are user-entered or machine-extracted from receipt images and are not independently verified. Check against the original receipts.'

  it('puts the accuracy note on the summary page, in full', async () => {
    const { exportReportPdf } = await import('./pdf')
    const { shareOrDownloadFile } = await import('./share')

    await exportReportPdf(makeReport(), [makeExpense({ imageId: undefined })])

    const file = (shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.calls[0][0] as File
    expect(await summaryPageProse(file)).toContain(ACCURACY_NOTE)
  })

  it('keeps the accuracy note when the report has no expenses at all', async () => {
    // An empty report still exports, and an empty page of figures is exactly
    // the case where a reader has least reason to doubt what little is there.
    const { exportReportPdf } = await import('./pdf')
    const { shareOrDownloadFile } = await import('./share')

    await exportReportPdf(makeReport(), [])

    const file = (shareOrDownloadFile as ReturnType<typeof vi.fn>).mock.calls[0][0] as File
    expect(await summaryPageProse(file)).toContain(ACCURACY_NOTE)
  })

  it('gives one business total, and no conversion, for an all-USD report', async () => {
    const strings = await summaryOf(makeReport(), [makeExpense({ imageId: undefined })])
    expect(strings.filter((s) => s === 'Business total')).toHaveLength(2)
    expect(strings.filter((s) => s === '$12.50')).toHaveLength(3)
    expect(strings.join(' ')).not.toMatch(/USD|US dollars|Personal/i)
  })

  it('converts with the rate set, for each expense and in the total', async () => {
    const strings = await summaryOf(makeReport({ exchangeRates: { EUR: 1.08 } }), [
      makeExpense({ imageId: undefined, currency: 'EUR', amount: 100, personalAmount: 10 }),
    ])
    expect(strings).toContain('IN USD')
    expect(strings).toContain('$108.00')
    expect(strings).toContain('$10.80')
    expect(strings.filter((s) => s === '$97.20')).toHaveLength(2)
    expect(strings).toContain('Exchange rates entered by the employee: 1 EUR = 1.08 USD')
  })

  it('gives the total in each currency when a rate is missing, never a partial one as the total', async () => {
    const strings = await summaryOf(makeReport(), [makeExpense({ imageId: undefined, currency: 'EUR', amount: 100 })])
    expect(strings).toContain('No rate')
    expect(strings[strings.lastIndexOf('Business total') + 1]).toBe('€100.00')
    expect(strings.join(' ')).not.toContain('$')
    expect(strings).toContain('No exchange rate set for EUR, so the total is given in each currency.')
  })

  it('gives the card charge where there is one, and says which expenses have it', async () => {
    const strings = await summaryOf(makeReport({ exchangeRates: { EUR: 1.08 } }), [
      makeExpense({ imageId: undefined, currency: 'EUR', amount: 100, chargedUsd: 111.23 }),
      makeExpense({ id: 'e2', imageId: undefined, currency: 'EUR', amount: 10 }),
    ])
    expect(strings).toContain('$111.23')
    expect(strings).toContain('$10.80')
    expect(strings.filter((s) => s === '$122.03')).toHaveLength(3)
    expect(strings).toContain('Exchange rates entered by the employee: 1 EUR = 1.08 USD')
    expect(strings).toContain('US dollar amount charged to the card, entered by the employee: expense 1')
  })

  it('shows the USD column with card charges and no exchange rate at all', async () => {
    const strings = await summaryOf(makeReport(), [
      makeExpense({ imageId: undefined, currency: 'EUR', amount: 100, chargedUsd: 111.23 }),
    ])
    expect(strings).toContain('IN USD')
    expect(strings[strings.lastIndexOf('Business total') + 1]).toBe('$111.23')
    expect(strings.join(' ')).not.toMatch(/exchange rate/i)
  })

  it('carries the logo, the trip dates and page numbers', async () => {
    const strings = await summaryOf(makeReport({ startDate: '2026-07-18', endDate: '2026-07-20' }), [
      makeExpense({ imageId: undefined }),
    ])
    expect(strings).toContain('Jul 18, 2026 to Jul 20, 2026')
    expect(strings).toContain('Page 1 of 2')
  })

  it('uses US Letter where that is the usual paper, and A4 elsewhere', async () => {
    const { paperFor } = await import('./pdf')
    expect(['en-US', 'en', 'fr-CA', 'es-MX', undefined, 'not a locale'].map(paperFor)).toEqual(Array(6).fill('letter'))
    expect(['en-GB', 'de', 'fr-FR', 'ja-JP'].map(paperFor)).toEqual(Array(4).fill('a4'))
  })

  it('takes a refund saved by an early version off the business total', async () => {
    const lines = await summaryOf(makeReport(), [
      makeExpense({ amount: 100 }),
      makeExpense({ id: 'e2', amount: -40, personalAmount: -40 }),
    ])
    // It read $100.00, above rows of $100.00 and -$40.00.
    expect(lines[lines.lastIndexOf('Business total') + 1]).toBe('$60.00')
    expect(lines).not.toContain('PERSONAL')
  })

  it('breaks totals in many currencies into lines instead of running them off the page', async () => {
    const codes = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'CHF']
    const lines = await summaryOf(
      makeReport(),
      codes.map((currency, i) => makeExpense({ id: `e${i}`, amount: 1234567.89, currency })),
    )
    const spent = lines.slice(lines.indexOf('Total spent') + 1, lines.lastIndexOf('Business total'))
    expect(spent.length).toBeGreaterThan(1)
    expect(spent.join(' ').split(' + ')).toHaveLength(codes.length)
  })

  it('writes a date the font cannot draw as yyyy-mm-dd', async () => {
    const real = Date.prototype.toLocaleDateString
    const spy = vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, _l, o) {
      return real.call(this, 'ja-JP', o)
    })
    try {
      const lines = await summaryOf(makeReport(), [makeExpense()])
      expect(lines).toContain('2026-07-18')
      expect(lines.filter((l) => /\d\?/.test(l))).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })
})
