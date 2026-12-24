// jsPDF's built-in Helvetica can only encode Windows-1252. A character
// outside it is not dropped or substituted: it goes into the page as raw
// UTF-16 bytes, which shows as a wrong glyph followed by gaps between every
// later character. A rupee amount came out as " ¹1 , 2 3 4 . 5 0".
//
// So a currency symbol or a letter with a plain form is replaced by one the
// font has, here. A line with anything else in it, such as Japanese or Arabic,
// is drawn by the browser instead (pdfInk.ts). Where there is no browser canvas
// to do that, a "?" stands in for the character, and the text around it stays
// readable.

// Windows-1252 beyond Latin-1: the characters it places at 0x80-0x9F.
const CP1252_EXTRAS = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'

// Currency symbols Helvetica cannot draw, replaced by the ISO code so the
// amount still says what it is in.
const CURRENCY_CODES: Record<string, string> = {
  '₹': 'INR',
  '₩': 'KRW',
  '₱': 'PHP',
  '฿': 'THB',
  '₽': 'RUB',
  '₪': 'ILS',
  '₫': 'VND',
  '₺': 'TRY',
  '₴': 'UAH',
  '₦': 'NGN',
  '₡': 'CRC',
  '₲': 'PYG',
  '₸': 'KZT',
  '₮': 'MNT',
  '₭': 'LAK',
  '₼': 'AZN',
  '₾': 'GEL',
  '₵': 'GHS',
  '៛': 'KHR',
  '৳': 'BDT',
  元: 'CNY',
}

function encodable(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0
  if (code === 0x0a || code === 0x0d || code === 0x09) return true
  if (code >= 0x20 && code <= 0x7e) return true
  if (code >= 0xa0 && code <= 0xff) return true
  return CP1252_EXTRAS.includes(ch)
}

// The Polish and Czech symbols are letters, one of which the font lacks:
// "12,00 zł" was drawn as "12,00 z?".
const LETTER_SYMBOLS: [RegExp, string][] = [
  [/(\d\s?)zł(?!\p{L})/gu, '$1PLN'],
  [/(\d\s?)Kč(?!\p{L})/gu, '$1CZK'],
]

// Letters with a stroke, which do not come apart into a letter and an accent.
const PLAIN_LETTERS: Record<string, string> = { ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ı: 'i', ħ: 'h', Ħ: 'H' }

/** What to draw for a character the font lacks, or null when nothing stands for it. */
function plainForm(ch: string): string | null {
  if (PLAIN_LETTERS[ch]) return PLAIN_LETTERS[ch]
  if (ch === '\u2212' || ch === '\u2010' || ch === '\u2011') return '-'
  // Digits of other scripts, such as "٣" and "५". Unicode keeps each set in a row, from 0 to 9.
  if (/\p{Nd}/u.test(ch)) {
    const code = ch.codePointAt(0) ?? 0
    let value = 0
    while (value < 9 && /\p{Nd}/u.test(String.fromCodePoint(code - value - 1))) value++
    return String(value)
  }
  if (ch === '\u066b') return '.'
  if (ch === '\u066c') return ','
  // "ś" without its accent, and full-width "５" as "5".
  const plain = ch.normalize('NFKD').replace(/\p{M}/gu, '')
  return plain && [...plain].every(encodable) ? plain : null
}

/** True when the built-in font can draw a string without a "?" standing in for anything. */
export function pdfCanDraw(text: string): boolean {
  return !pdfSafeText(text.replace(/[?？]/g, '')).includes('?')
}

/**
 * For a phone set to a language that writes currencies in its own letters,
 * such as "د.إ.": a function that puts the currency code in their place, so
 * that whoever approves the report can read every amount on it.
 */
export function currenciesAsCodes(codes: Iterable<string>): (money: string) => string {
  const pairs: [string, string][] = []
  for (const code of new Set(codes)) {
    try {
      const parts = new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).formatToParts(0)
      const symbol = parts.find((part) => part.type === 'currency')?.value
      if (symbol && !pdfCanDraw(symbol)) pairs.push([symbol, code])
    } catch {
      // Not a currency code. formatMoney writes those as they are.
    }
  }
  return (money) => pairs.reduce((text, [symbol, code]) => text.split(symbol).join(code), money)
}

/** Make a string safe to draw in jsPDF's built-in fonts. */
export function pdfSafeText(text: string): string {
  let out = ''
  // Composed first: "é" typed on a Mac can be an "e" and a separate accent.
  let composed = text.normalize('NFC')
  for (const [symbol, code] of LETTER_SYMBOLS) composed = composed.replace(symbol, code)
  for (const ch of composed) {
    if (encodable(ch)) {
      out += ch
      continue
    }
    const currency = CURRENCY_CODES[ch]
    if (currency) {
      // "₹1,234.50" -> "INR 1,234.50"; "1.234 ₫" -> "1.234 VND"
      const needsLeadingSpace = out.length > 0 && !/\s$/.test(out)
      out += `${needsLeadingSpace ? ' ' : ''}${currency} `
      continue
    }
    const code = ch.codePointAt(0) ?? 0
    // The spaces locales group digits with (fr-FR uses U+202F): a plain one.
    if (code === 0x202f || code === 0x2009 || code === 0x2007 || code === 0x2002 || code === 0x2003) {
      out += ' '
      continue
    }
    // Invisible direction and joining marks carry nothing to draw.
    if ((code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069) || code === 0x61c || code === 0xfeff) continue
    // Nor does what is left of an accent or an emoji's style mark.
    if (/\p{M}/u.test(ch)) continue
    out += plainForm(ch) ?? '?'
  }
  return out.replace(/ {2,}/g, ' ').replace(/ +$/gm, '')
}

const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u
const RTL_MARK = '\u200f'

/**
 * Whether a line runs right to left. As the Unicode rules have it, its first
 * letter decides, leaving out a name set apart by `isolate`.
 */
export function isRightToLeft(line: string): boolean {
  const outside = line.replace(/\u2068[^\u2069]*\u2069?/g, '')
  const first = /[\p{L}\u200e\u200f]/u.exec(outside)?.[0]
  return first !== undefined && (first === RTL_MARK || RTL_LETTER.test(first))
}

/**
 * A name typed by the user, for putting in a line with other things. Without
 * this an Arabic name turns the date or the number after it around.
 */
export function isolate(name: string): string {
  return RTL_LETTER.test(name) ? `\u2068${name}\u2069` : name
}

function segments(text: string, granularity: 'grapheme' | 'word'): string[] {
  if (typeof Intl.Segmenter !== 'function') return Array.from(text)
  return Array.from(new Intl.Segmenter(undefined, { granularity }).segment(text), (s) => s.segment)
}

/** The characters of a string as a reader counts them, so that cutting it short never halves an emoji. */
export function graphemes(text: string): string[] {
  return segments(text, 'grapheme')
}

// Closing punctuation stays on the line of the word before it, and an opening
// bracket goes with the word after it.
const NOT_FIRST = /^[\p{Pe}\p{Pf}\p{Po}ーｰ々]/u
const NOT_LAST = /[\p{Ps}\p{Pi}]$/u

/**
 * Break one line into lines that fit `width`. Unlike jsPDF's own, it breaks
 * between words that have no space between them, as in Chinese, Japanese and
 * Thai.
 */
export function wrapLine(text: string, width: number, widthOf: (text: string) => number): string[] {
  // The parts a break may go between: a word, with the punctuation on it.
  const parts: string[] = []
  for (const word of segments(text, 'word')) {
    const last = parts[parts.length - 1]
    if (last !== undefined && (NOT_FIRST.test(word) || NOT_LAST.test(last))) parts[parts.length - 1] = last + word
    else parts.push(word)
  }
  const lines: string[] = []
  let line = ''
  const fits = (more: string) => widthOf((line + more).trimEnd()) <= width
  const breakLine = () => {
    lines.push(line.trimEnd())
    line = ''
  }
  for (const part of parts) {
    if (!fits(part) && line) breakLine()
    if (fits(part)) {
      // A line does not start with the space it was broken at.
      line = line || lines.length === 0 ? line + part : part.trimStart()
      continue
    }
    // One word wider than the line, such as a web address.
    for (const ch of graphemes(part)) {
      if (!fits(ch) && line) breakLine()
      line += ch
    }
  }
  if (line || lines.length === 0) lines.push(line.trimEnd())
  // A line of an Arabic note that happens to start with "Uber" still runs
  // right to left.
  if (!isRightToLeft(text)) return lines
  return lines.map((l) => (isRightToLeft(l) ? l : RTL_MARK + l))
}
