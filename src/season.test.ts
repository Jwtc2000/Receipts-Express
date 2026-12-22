// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applySeason, currentSeason, decorationsOn, seasonOn, setDecorations } from './season'

const day = (month: number, date: number) => new Date(2026, month - 1, date, 12)

describe('seasonOn', () => {
  it.each([
    [day(11, 14), null],
    [day(11, 15), 'harvest'],
    [day(11, 26), 'harvest'],
    [day(11, 30), 'harvest'],
    [day(12, 1), 'winter'],
    [day(12, 31), 'winter'],
    [new Date(2027, 0, 6, 23, 59), 'winter'],
    [new Date(2027, 0, 7, 0, 1), null],
    [day(7, 4), null],
  ])('%s is %s', (date, season) => {
    expect(seasonOn(date)).toBe(season)
  })
})

describe('the holiday decorations', () => {
  const page = () => document.implementation.createHTMLDocument('')
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('are off until someone asks for them', () => {
    const doc = page()
    expect(decorationsOn()).toBe(false)
    expect(applySeason(doc, day(12, 15))).toBeNull()
    expect(currentSeason(doc)).toBeNull()
  })

  it('mark the page in season once turned on, and stop when turned off', () => {
    const doc = page()
    setDecorations(true)
    expect(applySeason(doc, day(12, 15))).toBe('winter')
    expect(currentSeason(doc)).toBe('winter')
    setDecorations(false)
    expect(applySeason(doc, day(12, 15))).toBeNull()
    expect(doc.documentElement.dataset.season).toBeUndefined()
  })

  it('go away by themselves outside the season', () => {
    const doc = page()
    setDecorations(true)
    applySeason(doc, day(11, 20))
    expect(currentSeason(doc)).toBe('harvest')
    expect(applySeason(doc, day(2, 1))).toBeNull()
    expect(currentSeason(doc)).toBeNull()
  })

  it('stay off, without failing, when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => setDecorations(true)).not.toThrow()
    expect(decorationsOn()).toBe(false)
  })
})
