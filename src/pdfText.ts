// jsPDF's built-in Helvetica can only encode Windows-1252. A character
// outside it is not dropped or substituted: it goes into the page as raw
// UTF-16 bytes, which shows as a wrong glyph followed by gaps between every
// later character. A rupee amount came out as " ¹1 , 2 3 4 . 5 0".
//
// Embedding a Unicode font would fix every script, at the cost of shipping
// and licensing one. This is the smaller step: make amounts always legible,
// and make anything else that cannot be drawn visibly a placeholder instead
// of corrupting the text around it.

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
  // Arabic and Persian digits.
  const code = ch.codePointAt(0) ?? 0
  if (code >= 0x660 && code <= 0x669) return String(code - 0x660)
  if (code >= 0x6f0 && code <= 0x6f9) return String(code - 0x6f0)
  if (ch === '\u066b') return '.'
  if (ch === '\u066c') return ','
  // "ś" without its accent, and full-width "５" as "5".
  const plain = ch.normalize('NFKD').replace(/\p{M}/gu, '')
  return plain && [...plain].every(encodable) ? plain : null
}

/** True when a string can be drawn without a "?" standing in for anything. */
export function pdfCanDraw(text: string): boolean {
  return text.includes('?') || !pdfSafeText(text).includes('?')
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
    if ((code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e) || code === 0x61c || code === 0xfeff) continue
    // Nor does what is left of an accent or an emoji's style mark.
    if (/\p{M}/u.test(ch)) continue
    out += plainForm(ch) ?? '?'
  }
  return out.replace(/ {2,}/g, ' ').replace(/ +$/gm, '')
}
