import { describe, expect, it } from 'vitest'
import { guessCategory } from './categoryGuess'

describe('guessing what a receipt is for', () => {
  it.each([
    ['Blue Fig Café', 'Meals'],
    ["McDonald's", 'Meals'],
    ['HARBOR HOTEL', 'Lodging'],
    ['City Taxi', 'Transport'],
    ['Shell', 'Transport'],
    ['Skyline Shuttle', 'Transport'],
    ['Example Airlines', 'Travel'],
    ['Office Depot', 'Supplies'],
    ['Science Museum', 'Entertainment'],
    ['Gästehaus Bäckerei Muster', 'Meals'],
    ['UBER EATS', null],
  ])('knows %s by its name', (merchant, category) => {
    expect(guessCategory(merchant, '')).toBe(category)
  })

  it.each([
    ['The Blue Fig', 'Server: Ana\nTable 12\nGuests 2\nCaesar salad 12.00\nTotal 14.50', 'Meals'],
    ['Quick Stop', 'Pump 4\nUnleaded\nGallons 10.2\nCoffee 2.00\nTotal 41.00', 'Transport'],
    ['Seaside LLC', 'Folio 1182\nRoom 204\n3 nights\nBreakfast 14.00\nGuest', 'Lodging'],
    ['Musterhaus', 'Zimmer 12\n2 Übernachtungen\nSumme 180,00', 'Lodging'],
    ['Northwind', 'E-ticket\nPassenger\nFlight 212\nBaggage 35.00', 'Travel'],
  ])('knows %s by what is on it', (merchant, text, category) => {
    expect(guessCategory(merchant, text)).toBe(category)
  })

  it('reads the receipt when the name says two things', () => {
    expect(guessCategory('Garden Inn Restaurant', 'Server Ana\nTable 4')).toBe('Meals')
    expect(guessCategory('UBER EATS', 'Your driver\nBurger 9.00\nFries 3.00')).toBe('Meals')
  })

  it.each([
    ['one word that could be there by chance', 'Acme', 'Coffee mug 8.00\nTotal 8.00'],
    ['nothing to go on', 'Acme', 'Total 8.00\nThank you'],
    ['two kinds level', 'Acme', 'Coffee\nTea\nPens\nPaper'],
    ['words inside other words', 'Dinnerware & Innovations', 'Steamer\nTeapot'],
    ['a phone number', 'Acme', 'Toll free 800 555 0100\nHow was your trip?'],
    ['a street and a town', 'Acme', '12 Oak Lane\nCosta Mesa, CA 92626'],
    ['an empty receipt', '', ''],
  ])('leaves it as Other with %s', (_why, merchant, text) => {
    expect(guessCategory(merchant, text)).toBeNull()
  })
})
