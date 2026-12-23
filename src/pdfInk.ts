// Draws the lines jsPDF's built-in font cannot: Chinese, Japanese, Korean,
// Arabic, Hebrew, Cyrillic, Thai, emoji and the rest of Unicode.
//
// The device already has fonts for the languages its owner reads, and the
// browser already knows how to join Arabic letters and run them right to left.
// So a line with a character Helvetica lacks is drawn by the browser on a
// canvas, and placed in the PDF as a small sharp picture. The alternative,
// embedding fonts, would mean downloading several megabytes per language and
// a text shaping engine. Nothing is downloaded or sent here, and a line the
// built-in font can draw is still drawn by it, exactly as before.
//
// The words go in beside the picture as its "actual text", which is what a PDF
// viewer uses to search, copy and read aloud.
import type { jsPDF } from 'jspdf'
import { isRightToLeft, pdfCanDraw, pdfSafeText, wrapLine } from './pdfText'
import { encodePng } from './png'

/** Canvas pixels per point: 432 dots per inch, so small print stays sharp on paper. */
const SCALE = 6
/** Nothing on a page is wider than this many points, whatever it is asked to draw. */
const MAX_WIDTH = 800
/** The nearest thing to the PDF's Helvetica for the Latin letters in the line. */
const FONT_FAMILY = 'Helvetica, Arial, sans-serif'
const PAD = 2
/** Marks that only steer the direction of text, left out of what is searched and copied. */
const DIRECTION_MARKS = /[\u200e\u200f\u2066-\u2069]/g

type Align = 'left' | 'center' | 'right'

/**
 * Make `doc.text`, `doc.splitTextToSize` and `doc.getTextWidth` take any text.
 * It is done here, at the entry points, rather than at each call, so that a
 * line added to the PDF later cannot forget it (see pdfText.ts for what goes
 * wrong with a character the font lacks).
 */
export function drawAnyText(doc: jsPDF): void {
  const nativeText = doc.text.bind(doc) as (text: string | string[], x: number, y: number, options?: object) => jsPDF
  const nativeSplit = doc.splitTextToSize.bind(doc) as (text: string, width: number) => string[]
  const nativeWidth = doc.getTextWidth.bind(doc) as (text: string) => number
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  // Puts a raw operator on the page. jsPDF's own plugins use it; its types leave it out.
  const { write } = doc.internal as unknown as { write: (operator: string) => void }
  const pictures = new Map<string, Picture>()

  /** Whether this line has to be drawn by the browser. Without a canvas nothing is, and "?" stands in. */
  const isPicture = (text: string) => ctx !== null && !pdfCanDraw(text)
  const canvasFont = () => `${doc.getFont().fontStyle === 'bold' ? 'bold ' : ''}${doc.getFontSize() * SCALE}px ${FONT_FAMILY}`

  const widthOf = (text: string): number => {
    if (!ctx || !isPicture(text)) return nativeWidth(pdfSafeText(text))
    ctx.font = canvasFont()
    return ctx.measureText(text).width / SCALE
  }

  const drawLine = (text: string, x: number, y: number, align: Align): void => {
    if (!ctx || !isPicture(text)) {
      nativeText(pdfSafeText(text), x, y, { align })
      return
    }
    const color = doc.getTextColor()
    const key = `ink:${canvasFont()}:${color}:${text}`
    let picture = pictures.get(key)
    if (!picture) {
      picture = paint(ctx, text, canvasFont(), color)
      pictures.set(key, picture)
    }
    const left = x - (align === 'right' ? picture.advance : align === 'center' ? picture.advance / 2 : 0)
    // Invisible, and only there for the "actual text" to hang on.
    write(`/Span <</ActualText <${utf16Hex(text)}>>> BDC`)
    nativeText('.', left, y, { renderingMode: 'invisible' })
    // The key is the picture's name in the file, so a line drawn on every page
    // is stored once.
    doc.addImage(picture.png, 'PNG', left - picture.left, y - picture.top, picture.width, picture.height, key, 'SLOW')
    write('EMC')
  }

  const target = doc as unknown as Record<string, unknown>
  target.getTextWidth = widthOf
  target.splitTextToSize = (text: string, width: number): string[] => {
    if (!isPicture(text)) return nativeSplit(pdfSafeText(text), width)
    return text
      .split(/\r?\n/)
      .flatMap((line) => (isPicture(line) ? wrapLine(line, width, widthOf) : nativeSplit(pdfSafeText(line), width)))
  }
  target.text = (text: string | string[], x: number, y: number, options: { align?: Align } = {}): jsPDF => {
    const lines = Array.isArray(text) ? text : [text]
    if (!lines.some(isPicture)) {
      return nativeText(Array.isArray(text) ? text.map(pdfSafeText) : pdfSafeText(text), x, y, options)
    }
    lines.forEach((line, i) => drawLine(line, x, y + i * doc.getLineHeight(), options.align ?? 'left'))
    return doc
  }
}

/** One line of text as a picture. Lengths are in points; `left` and `top` run from its corner to the start of the baseline. */
interface Picture {
  png: Uint8Array
  advance: number
  left: number
  top: number
  width: number
  height: number
}

function paint(ctx: CanvasRenderingContext2D, text: string, font: string, color: string): Picture {
  const setUp = () => {
    ctx.font = font
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.direction = isRightToLeft(text) ? 'rtl' : 'ltr'
    ctx.fillStyle = color
  }
  setUp()
  const box = ctx.measureText(text)
  const left = Math.ceil(Math.max(0, box.actualBoundingBoxLeft)) + PAD
  const top = Math.ceil(Math.max(0, box.actualBoundingBoxAscent)) + PAD
  const width = Math.min(MAX_WIDTH * SCALE, left + Math.ceil(Math.max(box.width, box.actualBoundingBoxRight)) + PAD)
  const height = top + Math.ceil(Math.max(0, box.actualBoundingBoxDescent)) + PAD
  ctx.canvas.width = width
  ctx.canvas.height = height
  // Resizing a canvas clears its settings along with its pixels.
  setUp()
  ctx.fillText(text, left, top)
  const { data } = ctx.getImageData(0, 0, width, height)
  keepOneColor(data, ctx)
  return {
    png: encodePng(data, width, height),
    advance: box.width / SCALE,
    left: left / SCALE,
    top: top / SCALE,
    width: width / SCALE,
    height: height / SCALE,
  }
}

/**
 * Give the pixels at the edges of the letters, and the empty ones around them,
 * the exact colour of the text (see png.ts). An emoji's own colours are left.
 */
function keepOneColor(data: Uint8ClampedArray, ctx: CanvasRenderingContext2D): void {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(String(ctx.fillStyle).slice(i, i + 2), 16))
  for (let i = 0; i < data.length; i += 4) {
    // The fainter a pixel, the more roughly the canvas remembers its colour.
    const slack = data[i + 3] === 0 ? 255 : 4 + 255 / data[i + 3]
    if (Math.abs(data[i] - r) > slack || Math.abs(data[i + 1] - g) > slack || Math.abs(data[i + 2] - b) > slack) continue
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
  }
}

/** Text as a PDF hexadecimal string: UTF-16, starting with its byte order mark. */
function utf16Hex(text: string): string {
  const units = [0xfeff]
  const plain = text.replace(DIRECTION_MARKS, '')
  for (let i = 0; i < plain.length; i++) units.push(plain.charCodeAt(i))
  return units.map((unit) => unit.toString(16).padStart(4, '0')).join('')
}
