import { afterEach, describe, expect, it, vi } from 'vitest'
import { currenciesAsCodes, graphemes, isolate, isRightToLeft, pdfCanDraw, pdfSafeText, wrapLine } from './pdfText'

describe('pdfSafeText', () => {
  it('leaves text the built-in font can draw exactly as it is', () => {
    const text = 'Café “Zürich” — €1,234.50 · £7.99 · $5'
    expect(pdfSafeText(text)).toBe(text)
  })

  it('writes a currency symbol the font lacks as its ISO code', () => {
    expect(pdfSafeText('₹1,234.50')).toBe('INR 1,234.50')
    expect(pdfSafeText('TOTAL ₩15,000')).toBe('TOTAL KRW 15,000')
    expect(pdfSafeText('1.234 ₫')).toBe('1.234 VND')
  })

  it('turns the narrow no-break space some locales group digits with into a plain space', () => {
    expect(pdfSafeText('1 234,50 €')).toBe('1 234,50 €')
  })

  it('shows a placeholder for a character it cannot draw, and nothing else changes', () => {
    expect(pdfSafeText('東京 lunch')).toBe('?? lunch')
  })

  it('never returns a character outside Windows-1252', () => {
    const out = pdfSafeText('₹ ₩ 東京 Привет  ​ zł Kč ✓')
    for (const ch of out) expect(ch.codePointAt(0)).toBeLessThanOrEqual(0x2122)
    expect(out).not.toMatch(/[Ā-ſЀ-ӿ　-鿿]/)
  })

  it('draws letters and digits the font lacks as the nearest it has', () => {
    expect(pdfSafeText('Łódź, Şişli')).toBe('Lódz, Sisli')
    expect(pdfSafeText('Cafe\u0301')).toBe('Café')
    expect(pdfSafeText('５００ ٣٤٫٥')).toBe('500 34.5')
    expect(pdfSafeText('१,२३४.५०')).toBe('1,234.50')
    expect(pdfSafeText('❤️')).toBe('?')
  })

  it('keeps an amount readable in the way Polish, Czech, Swedish and Japanese write it', () => {
    expect(pdfSafeText('1234,50 zł')).toBe('1234,50 PLN')
    expect(pdfSafeText('1 234,50 Kč')).toBe('1 234,50 CZK')
    expect(pdfSafeText('\u22125,00 kr')).toBe('-5,00 kr')
    expect(pdfSafeText('￥1,980')).toBe('¥1,980')
  })
})

describe('pdfCanDraw', () => {
  it('is false only for text the built-in font would show a "?" in', () => {
    expect(pdfCanDraw('Café Łódź ₹500 — ok?')).toBe(true)
    expect(pdfCanDraw('東京')).toBe(false)
    expect(pdfCanDraw('東京?')).toBe(false)
    expect(pdfCanDraw('مطعم')).toBe(false)
    expect(pdfCanDraw('Coffee ☕')).toBe(false)
  })
})

describe('direction', () => {
  it('goes by the first letter', () => {
    expect(isRightToLeft('مطعم Uber')).toBe(true)
    expect(isRightToLeft('12. קפה')).toBe(true)
    expect(isRightToLeft('Uber مطعم')).toBe(false)
    expect(isRightToLeft('東京 2026')).toBe(false)
  })

  it('leaves a line of the app\'s own running left to right around an Arabic name', () => {
    expect(isRightToLeft(`${isolate('مطعم الشام')} · Dec 10, 2026 · Meals`)).toBe(false)
    // Cut short, so the closing mark is gone.
    expect(isRightToLeft(isolate('مطعم الشام').slice(0, -3))).toBe(false)
    expect(isolate('Cafe')).toBe('Cafe')
    expect(pdfSafeText('\u2068Cafe\u2069')).toBe('Cafe')
  })
})

describe('wrapLine', () => {
  // Every character one wide.
  const widthOf = (text: string) => graphemes(text).length
  const plain = (lines: string[]) => lines.map((l) => l.replace(/\u200f/g, ''))

  it('breaks Chinese and Japanese without needing spaces, and loses nothing', () => {
    const note = '取引先の田中さんと昼食。新製品の価格と納期について話し合いました。'
    const lines = wrapLine(note, 10, widthOf)
    expect(lines.join('')).toBe(note)
    for (const line of lines) {
      expect(widthOf(line)).toBeLessThanOrEqual(10)
      expect(line).not.toMatch(/^[。、]/)
    }
  })

  it('breaks between words where there are spaces', () => {
    expect(wrapLine('Обед с партнёрами в кафе', 12, widthOf)).toEqual(['Обед с', 'партнёрами в', 'кафе'])
  })

  it('cuts one very long word, and never halves an emoji', () => {
    expect(wrapLine('👩‍👩‍👧'.repeat(5), 2, widthOf)).toEqual(['👩‍👩‍👧👩‍👩‍👧', '👩‍👩‍👧👩‍👩‍👧', '👩‍👩‍👧'])
  })

  it('keeps every line of an Arabic note running right to left', () => {
    const lines = wrapLine('عشاء مع الفريق Uber من الفندق', 14, widthOf)
    expect(plain(lines)).toContain('Uber من الفندق')
    for (const line of lines) expect(isRightToLeft(line)).toBe(true)
  })
})

describe('currenciesAsCodes', () => {
  afterEach(() => vi.restoreAllMocks())

  it('writes a currency named in Arabic letters as its code, and leaves the others', () => {
    const { NumberFormat } = Intl
    vi.spyOn(Intl, 'NumberFormat').mockImplementation(function (_: unknown, options: Intl.NumberFormatOptions) {
      return new NumberFormat('ar-EG', options)
    } as unknown as typeof Intl.NumberFormat)
    const money = (currency: string) => new NumberFormat('ar-EG', { style: 'currency', currency }).format(185.5)
    const readable = currenciesAsCodes(['AED', 'USD', 'not a code'])
    expect(pdfSafeText(readable(money('AED'))).trim()).toBe('185.50\u00a0AED')
    expect(readable(money('USD'))).toBe(money('USD'))
  })
})
