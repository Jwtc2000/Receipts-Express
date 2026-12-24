import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetFakeIndexedDB } from './test/idb-reset'

let store: typeof import('./draftStore')
let held: string[] = []
beforeEach(async () => {
  resetFakeIndexedDB()
  held = []
  vi.stubGlobal('navigator', { locks: { query: async () => ({ held: held.map((name) => ({ name })) }) } })
  store = await import('./draftStore')
})

const kept = (merchant: string) => ({ fields: { merchant }, typed: ['merchant'], scanned: {}, autoTitle: null })
const photo = (text: string) => new Blob([text], { type: 'image/jpeg' })

describe('a receipt that is not saved yet', () => {
  it('comes back with its photos, and keeps them when only the fields change', async () => {
    await store.keepDraft('a', kept('Cafe'), [photo('one'), photo('two')])
    await store.keepDraft('a', kept('Cafe Rouge'))
    const [draft] = await store.listDrafts()
    expect(draft).toMatchObject({ id: 'a', fields: { merchant: 'Cafe Rouge' }, typed: ['merchant'] })
    const pages = await store.draftPages('a')
    expect(await Promise.all(pages.map((p) => p.text()))).toEqual(['one', 'two'])
    expect(pages[0].type).toBe('image/jpeg')
  })

  it('is gone once let go, also when a write was still under way', async () => {
    void store.keepDraft('a', kept('Cafe'), [photo('one')])
    void store.dropDraft('a')
    expect(await store.listDrafts()).toEqual([])
    expect(await store.draftPages('a')).toEqual([])
  })

  it('is not offered while another tab has it open', async () => {
    await store.keepDraft('a', kept('Cafe'))
    held = ['fareleaf-draft:a']
    expect(await store.listDrafts()).toEqual([])
  })

  it('gets out of the way when the browser will not store it', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new DOMException('', 'SecurityError') } })
    await expect(store.keepDraft('a', kept('Cafe'))).resolves.toBeUndefined()
    await expect(store.listDrafts()).resolves.toEqual([])
  })
})
