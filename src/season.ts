/**
 * Holiday decorations: a string of lights under the header, snow, seasonal
 * glyphs and a one-line greeting. They are off unless someone turns them on
 * in the menu, and then show themselves by the device's own date:
 *
 * - `harvest`: 15 to 30 November, around Thanksgiving: leaves, acorns and
 *   pumpkins drifting across the header.
 * - `winter`: 1 December to 6 January: snow, trees, gifts, stars and
 *   ornaments.
 * - `null`: no decorations.
 *
 * Only decoration changes. The app's colours are the same all year, and
 * exported PDFs never carry any of this.
 */
export type Season = 'harvest' | 'winter' | null

export function seasonOn(now: Date = new Date()): Season {
  const month = now.getMonth()
  const day = now.getDate()
  if (month === 10 && day >= 15) return 'harvest'
  if (month === 11 || (month === 0 && day <= 6)) return 'winter'
  return null
}

const DECORATIONS_KEY = 'br.holidayDecorations'

/** Whether this device has asked for the decorations. Off by default. */
export function decorationsOn(): boolean {
  try {
    return localStorage.getItem(DECORATIONS_KEY) === 'on'
  } catch {
    return false
  }
}

/** Remember the choice on this device. It is not part of a backup. */
export function setDecorations(on: boolean): void {
  try {
    if (on) localStorage.setItem(DECORATIONS_KEY, 'on')
    else localStorage.removeItem(DECORATIONS_KEY)
  } catch {
    // Storage is full or blocked: the choice lasts until the next reload.
  }
}

/** Mark the page with the season, for styles.css, when the decorations are wanted. */
export function applySeason(
  doc: Document = document,
  now: Date = new Date(),
  wanted: boolean = decorationsOn(),
): Season {
  const season = wanted ? seasonOn(now) : null
  const root = doc.documentElement
  if (season) root.dataset.season = season
  else delete root.dataset.season
  return season
}

/** The season the page is marked with. */
export function currentSeason(doc: Document = document): Season {
  const s = doc.documentElement.dataset.season
  return s === 'harvest' || s === 'winter' ? s : null
}
