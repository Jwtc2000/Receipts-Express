import { beforeEach, describe, expect, it } from 'vitest'
import { resetFakeIndexedDB } from './test/idb-reset'
import type { Expense, Report } from './types'

// Every record here is invented.
const PIXELS = Buffer.from('not really a picture, but bytes').toString('base64')
const report = (n: number, more: Partial<Report> = {}): Report => ({ id: `r${n}`, name: `Trip ${n}`, createdAt: n, ...more })
const expense = (n: number, r: number, more: Partial<Expense> = {}): Expense => ({
  id: `e${n}`,
  reportId: `r${r}`,
  position: n,
  title: `Expense ${n}`,
  merchant: 'Example {"Cafe"} \\',
  amount: n + 0.5,
  currency: 'USD',
  date: '2026-12-01',
  category: 'Meals',
  notes: 'a, b: [c] {"id":"x"} 日本',
  createdAt: n,
  imageId: `p${n}`,
  ...more,
})
const image = (n: number) => ({ id: `p${n}`, dataUrl: `data:image/jpeg;base64,${PIXELS}` })
const PROFILE = { name: 'Example Person', employeeId: 'E1', costCenter: 'CC', projectNumber: 'P1', projects: ['P1'] }
const backup = {
  app: 'receipts-express',
  version: 1,
  exportedAt: '2026-12-20T10:00:00.000Z',
  reports: [report(1, { exchangeRates: { GBP: 1.27 } }), report(2)],
  expenses: [expense(1, 1), expense(2, 1), expense(3, 2, { extraImageIds: ['p4'] })],
  images: [image(1), image(2), image(3), image(4)],
  profile: PROFILE,
}
const TEXT = JSON.stringify(backup)
const { profile: _, ...noProfile } = backup
const asFile = (text: string) => new File([text], 'backup.json')
const salvage = async (text: string) => (await import('./salvage')).salvageBackup(asFile(text))
const upTo = (marker: string) => TEXT.slice(0, TEXT.indexOf(marker) + marker.length)
const ids = (records: { id: string }[]) => records.map((r) => r.id)

beforeEach(() => {
  resetFakeIndexedDB()
  localStorage.clear()
})

describe('reading a damaged backup', () => {
  it('reads a sound file whole, with nothing lost', async () => {
    for (const file of [TEXT, JSON.stringify(backup, null, 2), JSON.stringify(noProfile)]) {
      const plan = (await salvage(file))!
      expect(plan.reports).toEqual(backup.reports)
      expect(plan.expenses).toEqual(backup.expenses)
      expect(plan.images).toHaveLength(4)
      expect(plan.counts).toMatchObject({ missingImages: 0, overwrites: 0 })
      expect(plan.damage).toEqual({
        cutOffIn: null,
        unreadableReports: 0,
        unreadableExpenses: 0,
        duplicates: 0,
        regrouped: 0,
        keptHere: 0,
        unownedImages: 0,
        profileLost: false,
      })
    }
  })

  it('keeps every expense when the file stops in the photos, and counts the photos lost', async () => {
    const plan = (await salvage(upTo('"id":"p3","dataUrl":"data:image/jpeg;base64,bm90')))!
    expect(ids(plan.expenses)).toEqual(['e1', 'e2', 'e3'])
    expect(ids(plan.images)).toEqual(['p1', 'p2'])
    expect(plan.counts.missingImages).toBe(2)
    expect(plan.damage).toMatchObject({ cutOffIn: 'images', unreadableExpenses: 0, profileLost: true })
    expect(plan.exportedAt).toBe(backup.exportedAt)
  })

  it('says so when the file stops in the expenses, even between two of them', async () => {
    for (const text of [upTo('"title":"Expense 3"'), TEXT.slice(0, TEXT.indexOf(',{"id":"e3"'))]) {
      const plan = (await salvage(text))!
      expect(ids(plan.expenses)).toEqual(['e1', 'e2'])
      expect(plan.damage).toMatchObject({ cutOffIn: 'expenses', unreadableExpenses: 0 })
    }
  })

  // A file whose end was never written can keep its full length, filled with zeros.
  it('reads a file whose end is blank', async () => {
    const cut = upTo('"id":"p2"')
    const plan = (await salvage(cut + '\0'.repeat(5000)))!
    expect(ids(plan.expenses)).toEqual(['e1', 'e2', 'e3'])
    expect(plan.damage).toMatchObject({ cutOffIn: 'images', unreadableExpenses: 0 })
  })

  it('steps past one bad expense, and counts it and the photo it leaves behind', async () => {
    for (const [from, to] of [
      ['"title":"Expense 2"', '"title:"Expense 2"'],
      ['"title":"Expense 2"', '"title":"Expense 2'],
      ['"title":"Expense 2"', '"title":"Exp\0\0\0ense 2"'],
      ['"amount":2.5', '"amount":"2.5"'],
    ]) {
      const plan = (await salvage(TEXT.replace(from, to)))!
      expect(ids(plan.expenses), to).toEqual(['e1', 'e3'])
      expect(plan.damage, to).toMatchObject({ cutOffIn: null, unreadableExpenses: 1, unownedImages: 1, profileLost: false })
      expect(plan.profile).toEqual(PROFILE)
    }
  })

  it('puts the expenses of an unreadable report into a new one', async () => {
    const plan = (await salvage(TEXT.replace('"name":"Trip 1"', '"name":Trip 1"')))!
    const made = plan.reports.find((r) => r.name === 'Recovered expenses')!
    expect(plan.reports).toHaveLength(2)
    expect(plan.expenses.filter((e) => e.reportId === made.id).map((e) => e.id)).toEqual(['e1', 'e2'])
    expect(plan.damage).toMatchObject({ unreadableReports: 1, regrouped: 2, unreadableExpenses: 0 })
  })

  it('uses the report on this device, and adds no second one when the file is restored twice', async () => {
    const db = await import('./db')
    const { commitBackup } = await import('./backup')
    const damaged = TEXT.replace('"name":"Trip 1"', '"name":Trip 1"')
    await commitBackup((await salvage(damaged))!)
    const again = (await salvage(damaged))!
    expect(again.damage!.regrouped).toBe(0)
    await commitBackup(again)
    expect(await db.listReports()).toHaveLength(2)
    expect(await db.listHiddenExpenses()).toEqual([])

    await db.saveReport(report(1))
    await db.deleteExpense('e1')
    const known = (await salvage(damaged))!
    expect(known.expenses.find((e) => e.id === 'e1')!.reportId).toBe('r1')
  })

  // Restoring it would have deleted the new photo and had none to put back.
  it('leaves an expense on this device alone when the file has lost its photo', async () => {
    const db = await import('./db')
    await db.saveReport(report(1))
    await db.saveExpenseWithImage(expense(2, 1, { imageId: 'new-photo' }), [{ id: 'new-photo', blob: new Blob(['x']) }], [])
    const plan = (await salvage(upTo('"id":"p2"')))!
    expect(ids(plan.expenses)).toEqual(['e1', 'e3'])
    expect(plan.damage!.keptHere).toBe(1)
    expect(plan.counts.missingImages).toBe(2)
  })

  it('drops an image that is an address, and never fetches it', async () => {
    const plan = (await salvage(TEXT.replace(image(1).dataUrl, 'https://example.com/a.png')))!
    expect(ids(plan.images)).toEqual(['p2', 'p3', 'p4'])
    expect(plan.counts.missingImages).toBe(1)
  })

  it('uses the first of two records with one id', async () => {
    const plan = (await salvage(TEXT.replace('"id":"e2"', '"id":"e1"')))!
    expect(ids(plan.expenses)).toEqual(['e1', 'e3'])
    expect(plan.damage!.duplicates).toBe(1)
  })

  it('offers nothing for another file, a newer backup, or one with nothing left', async () => {
    expect(await salvage('{ not json')).toBeNull()
    expect(await salvage(TEXT.replace('receipts-express', 'another-app'))).toBeNull()
    expect(await salvage(TEXT.replace('"version":1', '"version":2').slice(0, -50))).toBeNull()
    expect(await salvage(upTo('"reports":[{"id":'))).toBeNull()
    expect(await salvage('')).toBeNull()
  })

  // Each of these, a megabyte long, would take hours if every opening were
  // followed to the end of the file.
  it('gives up quickly on a file made to be slow', async () => {
    const head = TEXT.slice(0, TEXT.indexOf('"reports":[') + 11)
    for (const piece of ['{"a":', '{"', '{":', '{"a":{"b":1},', '{"a":"', '{"a":[', '{   ', '"a":{"b":"\\\\"},']) {
      expect(await salvage(head + piece.repeat(1_000_000 / piece.length)), piece).toBeNull()
    }
  }, 10_000)

  // The guarantee: wherever the damage is, whatever comes back is a record
  // exactly as it was written, and everything before a cut comes back.
  it('gives back whole records only, wherever the file is cut', async () => {
    for (let at = 0; at < TEXT.length; at++) {
      const plan = await salvage(TEXT.slice(0, at))
      const whole = backup.expenses.filter((e) => TEXT.indexOf(JSON.stringify(e)) + JSON.stringify(e).length <= at)
      expect(plan?.expenses ?? [], `cut at ${at}`).toEqual(whole)
      if (plan && at < TEXT.indexOf('"profile"')) expect(plan.damage!.cutOffIn, `cut at ${at}`).not.toBeNull()
    }
  })

  it('loses no more than the records a damaged stretch touches', async () => {
    const start = TEXT.indexOf('"reports"') + 11
    const spans = backup.expenses.map((e) => {
      const from = TEXT.indexOf(JSON.stringify(e))
      return { e, from, to: from + JSON.stringify(e).length }
    })
    for (const junk of ['\0', '"', '{', '}', '\\', '']) {
      // Every third place: each stretch is three long.
      for (let at = start; at < TEXT.length; at += 3) {
        const plan = await salvage(TEXT.slice(0, at) + junk.repeat(3) + TEXT.slice(at + 3))
        const got = new Map((plan?.expenses ?? []).map((e) => [e.id, e]))
        for (const { e, from, to } of spans) {
          // The braces and the comma on either side count as touching it.
          if (at + 3 < from - 1 || at > to + 1) {
            expect({ ...got.get(e.id), reportId: e.reportId }, `${JSON.stringify(junk)} at ${at}`).toEqual(e)
          }
        }
      }
    }
  }, 20_000)
})
