import { describe, expect, it, vi } from 'vitest'
import { asksAboutDate, readLocale } from './receiptLocale'

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }))
import { parseReceiptText } from './ocr'

// Every receipt here is invented.
const read = (...lines: string[]) => parseReceiptText(lines.join('\n'))

describe('dates that can be read two ways', () => {
  it.each([
    ['a euro receipt', ['Café Fictif', '03/11/2026', 'Total 12,50 €'], '2026-11-03', '2026-03-11'],
    ['a pound receipt', ['Mock Cabs', '06/10/2026', 'Total £14.20'], '2026-10-06', '2026-06-10'],
    ['a receipt known by its words', ['Casa Prueba', '04/09/2026', 'IVA 1,00', 'Importe 12,50'], '2026-09-04', '2026-04-09'],
    ['dots and nothing else to go by', ['Muster', '07.09.2026', '12,50'], '2026-09-07', '2026-07-09'],
  ])('reads %s day first, and gives the other date', (_, lines, date, otherDate) => {
    expect(read(...lines)).toMatchObject({ date, otherDate, isForeign: true })
  })

  it('reads a Canadian receipt month first, and gives the other date', () => {
    expect(read('Maple Demo', '11/07/2026', 'HST 13% $3.97', 'Total $34.47')).toMatchObject({
      date: '2026-11-07',
      otherDate: '2026-07-11',
      currency: 'CAD',
    })
  })

  it('has no other date once another date on the receipt settles the order', () => {
    const r = read('Rail Fictif', '28/10/2026', 'Voyage 03/11/2026', 'Total 86,00 €')
    expect(r.date).toBe('2026-10-28')
    expect(r.otherDate).toBeUndefined()
  })

  it('has no other date when day and month are the same, or only one order is possible', () => {
    expect(read('Café', '05/05/2026', 'Total 9,00 €').otherDate).toBeUndefined()
    expect(read('Café', '18/07/2026', 'Total 9,00 €')).toMatchObject({ date: '2026-07-18' })
    expect(read('Café', '18/07/2026', 'Total 9,00 €').otherDate).toBeUndefined()
  })

  it('leaves a US receipt month first with nothing to ask', () => {
    for (const mark of ['Springfield, IL 62701', 'Sales Tax 2.40']) {
      const r = read('Demo Diner', '03/11/2026', mark, 'Total 32.40', 'Gracias', 'Merci')
      expect(r).toMatchObject({ date: '2026-03-11', total: 32.4 })
      expect(r.otherDate).toBeUndefined()
      expect(r.isForeign).toBeUndefined()
    }
  })
})

describe('asksAboutDate', () => {
  it('asks for a foreign receipt, or one added in another currency, and only with two dates', () => {
    const otherDate = '2026-03-11'
    expect(asksAboutDate({ otherDate, isForeign: true }, 'USD')).toBe(true)
    expect(asksAboutDate({ otherDate }, 'eur')).toBe(true)
    expect(asksAboutDate({ otherDate }, 'USD')).toBe(false)
    expect(asksAboutDate({ isForeign: true }, 'EUR')).toBe(false)
  })
})

describe('dates with the month by name', () => {
  it.each([
    ['2 novembre 2026', '2026-11-02'],
    ['1er août 2026', '2026-08-01'],
    ['5 de octubre de 2026', '2026-10-05'],
    ['2. November 2026', '2026-11-02'],
    ['14. März 2026', '2026-03-14'],
    ['3 de outubro de 2026', '2026-10-03'],
    ['9 maggio 2026', '2026-05-09'],
    ['4 mei 2026', '2026-05-04'],
    ['14-NOV-26', '2026-11-14'],
  ])('reads %s', (text, date) => {
    expect(read('Hotel Fictif', text, 'Total 9,00 €').date).toBe(date)
  })
})

describe('totals', () => {
  it.each([
    ['Importe, not the cash', ['Importe 23,15 EUR', 'Efectivo 30,00', 'Cambio 6,85'], 23.15],
    ['Summe, not the cash', ['Summe 56,80 €', 'Bar 60,00', 'Rückgeld 3,20', 'MwSt 9,07'], 56.8],
    ['Zu zahlen', ['Zu zahlen EUR 6,85', 'Bar EUR 10,00'], 6.85],
    ['À payer, with more handed over', ['A PAYER 52,10 €', 'Reçu 60,00'], 52.1],
    ['the total with tax over the one without', ['Total HT 38,64', 'TVA 3,86', 'Total TTC 42,50 €'], 42.5],
    ['a total marked as including tax', ['TOTAL IVA incluido 38,40 €', 'Total IVA 3,49'], 38.4],
    ['thousands apart by a space', ['Total TTC 1 284,60 €'], 1284.6],
    ['thousands apart by an apostrophe', ["Total CHF 1'048.50"], 1048.5],
    ['yen, with no decimals', ['TOTAL ¥1980', 'Cash ¥2000'], 1980],
    ['yen with a separator', ['Fare 3,460', 'TOTAL ¥ 3,460'], 3460],
  ])('reads %s', (_, lines, total) => {
    expect(read('Tienda', ...lines).total).toBe(total)
  })
})

describe('currency', () => {
  const currency = (...lines: string[]) => readLocale(lines).currency
  it.each([
    ['EUR', ['Total 12,50 €']],
    ['EUR', ['TOTAL (EUR) 18,62']],
    ['GBP', ['Total £14.20']],
    ['JPY', ['TOTAL ¥1980']],
    ['CNY', ['Total ¥48.00']],
    ['CHF', ['Total CHF 48.50']],
    ['BRL', ['Total R$ 20,00']],
    ['CAD', ['TPS 5% 2,00', 'TOTAL 45,98 $']],
    ['MXN', ['RFC XXX000000XX0', 'Monterrey, Mexico', 'IVA $117.24', 'Total $850.00']],
    ['USD', ['Springfield, IL 62701', 'Total $32.40']],
  ])('reads %s', (code, lines) => {
    expect(currency(...lines)).toBe(code)
  })

  it('says when all there is is a "$"', () => {
    expect(readLocale(['Total $32.40']).dollarSign).toBe(true)
    expect(readLocale(['Total 32.40']).dollarSign).toBeUndefined()
    expect(readLocale(['Total €32.40']).dollarSign).toBeUndefined()
    expect(readLocale(['Springfield, IL 62701', 'Total $32.40']).dollarSign).toBeUndefined()
  })

  it('leaves out what the receipt does not settle', () => {
    expect(currency('Total $32.40')).toBeUndefined()
    expect(currency('Fecha 08/10/2026', 'Importe $ 125.50')).toBeUndefined()
    expect(currency('Total 32.40')).toBeUndefined()
    // One misread symbol among several dollars, and letters run into a "$".
    expect(currency('Pie $4.00', 'Tea $3.00', 'Total €7.00')).toBeUndefined()
    expect(currency('VISA$7.00')).toBeUndefined()
  })

  // OCR reads the asterisks of a masked card number as currency signs.
  it.each(['****¥1234', '*¥¥%¥1234', '**¥¥1234', '¥***1234', 'sx¥k1234', '**£*1234', '¥¥¥¥ 1234'])(
    'takes no currency from a card number read as %s',
    (mask) => {
      const found = read('Corner Market', 'Subtotal 120.00', 'Tax 8.25% 9.90', 'TOTAL 129.90', `VISA ${mask} 129.90`)
      expect(found.total).toBe(129.9)
      expect(found.currency).toBeUndefined()
      // With the total line unreadable, the card's digits are not it either.
      expect(read('Corner Market', 'Subtotal 120.00', `VISA ${mask} 129.90`).total).toBe(129.9)
    },
  )

  it('keeps the yen when a card number is printed beside it', () => {
    expect(read('Tienda', 'TOTAL ¥1980', 'VISA ¥¥**1234 ¥1980')).toMatchObject({ total: 1980, currency: 'JPY' })
    for (const line of ['¥1980', 'Amex¥1980', 'x¥1980', 'Visa: ¥1980']) expect(currency(line)).toBe('JPY')
  })

  it('takes a total with cents to be in no currency without them', () => {
    expect(read('Corner Market', 'Tea ¥4.00', 'Pie ¥ 1234', 'TOTAL 129.90', 'VISA ¥ 1234')).toMatchObject({ total: 129.9 })
    expect(currency('Pie ¥ 1234', 'TOTAL 129.90')).toBeUndefined()
    expect(currency('TOTAL 5 400,00 Ft')).toBe('HUF')
    expect(currency('Total ¥1,980')).toBe('JPY')
  })
})
